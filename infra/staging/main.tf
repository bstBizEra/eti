# eTravel staging (ADR-049). Synthetic sample data only; production hosting stays the Lao
# RFP (ADR-002). Portable shape: one container image, PostgreSQL 17 and (later) S3-compatible
# storage, so the same image and migrations move to a Lao provider unchanged.

locals {
  tags           = ["eti", "staging", "synthetic-only"]
  origin         = "https://${var.staging_domain}"
  ca_path        = "/tmp/do-db-ca.crt"
  db_host        = digitalocean_database_cluster.main.host
  db_port        = digitalocean_database_cluster.main.port
  db_name        = digitalocean_database_db.etravel.name
  db_tls         = "sslmode=verify-full&sslrootcert=${local.ca_path}"
  runtime_url    = "postgresql://eti_runtime:${urlencode(var.runtime_db_password)}@${local.db_host}:${local.db_port}/${local.db_name}?${local.db_tls}"
  gov_job_url    = "postgresql://eti_gov_job:${urlencode(var.gov_job_db_password)}@${local.db_host}:${local.db_port}/${local.db_name}?${local.db_tls}"
  notify_job_url = "postgresql://eti_notify_job:${urlencode(var.notify_job_db_password)}@${local.db_host}:${local.db_port}/${local.db_name}?${local.db_tls}"
  migrate_url    = "postgresql://eti_migrator:${urlencode(var.migrator_db_password)}@${local.db_host}:${local.db_port}/${local.db_name}?${local.db_tls}"
  # The image has no cluster CA; write it from the environment, then exec the process so it
  # receives signals. Single quotes keep the PEM out of App Platform's own command parsing.
  start      = "sh -c 'printf \"%s\\n\" \"$DATABASE_CA_CERT\" > ${local.ca_path} && exec node dist/server/main.js'"
  gov_job    = "sh -c 'printf \"%s\\n\" \"$DATABASE_CA_CERT\" > ${local.ca_path} && exec node dist/server/govNightly.js'"
  notify_job = "sh -c 'printf \"%s\\n\" \"$DATABASE_CA_CERT\" > ${local.ca_path} && exec node dist/server/notifyWorker.js'"
  migrate    = "sh -c 'printf \"%s\\n\" \"$DATABASE_CA_CERT\" > ${local.ca_path} && exec node dist/server/migrate.js'"
  # Partner test (ADR-108): nothing below is set unless partner_test is true.
  easypos_on = var.easypos_base_url != ""
  partner_test_env = merge(
    { for k, v in { STAGING_PARTNER_TEST = "true" } : k => v if var.partner_test },
    { for k, v in {
      PAYMENT_GATEWAY     = "easypos-sandbox"
      EASYPOS_BASE_URL    = var.easypos_base_url
      EASYPOS_PARTNER_ID  = var.easypos_partner_id
      EASYPOS_MERCHANT_ID = var.easypos_merchant_id
      EASYPOS_WEBHOOK_IPS = join(",", var.easypos_webhook_ips)
    } : k => v if local.easypos_on },
  )
  db_firewall_rules = concat(
    [for cidr in var.operator_cidrs : { type = "ip_addr", value = cidr }],
    var.app_enabled ? [{ type = "app", value = digitalocean_app.staging[0].id }] : [],
  )
}

resource "digitalocean_project" "staging" {
  name        = var.name_prefix
  description = "eTravel staging: synthetic sample data only (ADR-049). No real travellers, payments or policies."
  purpose     = "Web Application"
  environment = "Staging"
}

resource "digitalocean_vpc" "staging" {
  name     = "${var.name_prefix}-vpc"
  region   = var.region
  ip_range = var.vpc_ip_range
}

resource "digitalocean_container_registry" "main" {
  name                   = var.registry_name
  subscription_tier_slug = "basic"
  region                 = var.region
}

# Managed PostgreSQL 17: daily backups and point-in-time recovery are built in (7 days on
# DigitalOcean); the restore drill forks or copies from them (runbook step 7).
resource "digitalocean_database_cluster" "main" {
  name                 = "${var.name_prefix}-pg"
  engine               = "pg"
  version              = "17"
  size                 = var.database_size
  region               = var.region
  node_count           = 1
  private_network_uuid = digitalocean_vpc.staging.id
  project_id           = digitalocean_project.staging.id
  tags                 = local.tags

  lifecycle {
    # With no trusted source, a managed cluster accepts connections from any address.
    precondition {
      condition     = var.app_enabled || length(var.operator_cidrs) > 0
      error_message = "List at least one operator_cidrs entry until app_enabled is true, so the database never runs without trusted sources."
    }
  }

  maintenance_window {
    day  = "sunday"
    hour = "20:00:00" # UTC = Monday 03:00 Asia/Vientiane
  }
}

resource "digitalocean_database_db" "etravel" {
  cluster_id = digitalocean_database_cluster.main.id
  name       = "etravel"
}

data "digitalocean_database_ca" "main" {
  cluster_id = digitalocean_database_cluster.main.id
}

# Trusted sources: only the staging app and, during operator windows, the listed IPs.
resource "digitalocean_database_firewall" "main" {
  count      = length(local.db_firewall_rules) > 0 ? 1 : 0
  cluster_id = digitalocean_database_cluster.main.id

  dynamic "rule" {
    for_each = local.db_firewall_rules
    content {
      type  = rule.value.type
      value = rule.value.value
    }
  }
}

resource "digitalocean_app" "staging" {
  count      = var.app_enabled ? 1 : 0
  project_id = digitalocean_project.staging.id

  lifecycle {
    precondition {
      condition = !local.easypos_on || (
        var.partner_test && var.easypos_partner_id != "" && var.easypos_merchant_id != "" &&
        var.easypos_private_key != "" && length(var.easypos_webhook_ips) > 0
      )
      error_message = "easypos_base_url needs partner_test = true and every other easypos_* value."
    }
  }

  spec {
    name   = var.name_prefix
    region = var.app_region

    domain {
      name = var.staging_domain
      type = "PRIMARY"
      zone = var.dns_zone == "" ? null : var.dns_zone
    }

    # Fixed outgoing addresses, only when a partner must allow-list us. Omitting the block
    # releases them for good.
    dynamic "egress" {
      for_each = var.dedicated_egress ? [1] : []
      content {
        type = "DEDICATED_IP"
      }
    }

    alert {
      rule = "DEPLOYMENT_FAILED"
      destinations {
        emails = var.alert_emails
      }
    }

    alert {
      rule = "DOMAIN_FAILED"
      destinations {
        emails = var.alert_emails
      }
    }

    # Production mode with every production guard on (server/config.ts); partner_test adds the
    # simulated purchase to the api service only (ADR-108). Synthetic only:
    # ETRAVEL_LIVE_INTEGRATIONS is deliberately absent, so every integration keeps its
    # production default (payment, insurer bind, OTP and storage off; ADR-047).
    env {
      key   = "NODE_ENV"
      value = "production"
      scope = "RUN_TIME"
    }
    env {
      key   = "ETRAVEL_ENVIRONMENT"
      value = "staging"
      scope = "RUN_TIME"
    }
    env {
      key   = "DEV_LOGIN"
      value = "false"
      scope = "RUN_TIME"
    }
    env {
      key   = "DATABASE_CA_CERT"
      value = data.digitalocean_database_ca.main.certificate
      scope = "RUN_TIME"
    }

    job {
      name               = "migrate"
      kind               = "PRE_DEPLOY"
      instance_size_slug = var.app_instance_size
      run_command        = local.migrate

      image {
        registry_type = "DOCR"
        repository    = var.image_repository
        tag           = var.image_tag
      }

      env {
        key   = "DATABASE_URL"
        value = local.migrate_url
        type  = "SECRET"
        scope = "RUN_TIME"
      }
    }

    # Nightly government count job (ADR-070; owner decision 7 December 2026). App Platform
    # scheduled jobs are not in the Terraform provider (~> 2.55: PRE/POST/FAILED_DEPLOY only),
    # so a small worker sleeps until GOV_ROLLUP_HOUR in Vientiane and rebuilds the last three
    # months. Its login holds only etravel_gov_job (bootstrap-gov-job.sql).
    worker {
      name               = "gov-rollup"
      instance_count     = 1
      instance_size_slug = var.app_instance_size
      run_command        = local.gov_job

      image {
        registry_type = "DOCR"
        repository    = var.image_repository
        tag           = var.image_tag
      }

      env {
        key   = "DATABASE_URL"
        value = local.gov_job_url
        type  = "SECRET"
        scope = "RUN_TIME"
      }
      env {
        key   = "GOV_ROLLUP_HOUR"
        value = tostring(var.gov_rollup_hour)
        scope = "RUN_TIME"
      }
    }

    # Notification delivery worker (ADR-096; owner approval 13 December 2026). Claims queued
    # email/SMS/push deliveries and settles them. Every channel is off in production until the
    # Wave 2 provider accounts and reviewed live adapters exist, so on staging it only marks
    # deliveries SKIPPED. Its login holds only etravel_notify_job (bootstrap-notify-job.sql);
    # it needs the data key to open sealed destinations.
    worker {
      name               = "notify-delivery"
      instance_count     = 1
      instance_size_slug = var.app_instance_size
      run_command        = local.notify_job

      image {
        registry_type = "DOCR"
        repository    = var.image_repository
        tag           = var.image_tag
      }

      env {
        key   = "DATABASE_URL"
        value = local.notify_job_url
        type  = "SECRET"
        scope = "RUN_TIME"
      }
      env {
        key   = "DATA_ENCRYPTION_KEY"
        value = var.data_encryption_key
        type  = "SECRET"
        scope = "RUN_TIME"
      }
      env {
        key   = "NODE_ENV"
        value = "production"
        scope = "RUN_TIME"
      }
    }

    service {
      name               = "api"
      instance_count     = 1
      instance_size_slug = var.app_instance_size
      http_port          = 4180
      run_command        = local.start

      image {
        registry_type = "DOCR"
        repository    = var.image_repository
        tag           = var.image_tag
      }

      health_check {
        http_path             = "/api/v1/health/ready"
        initial_delay_seconds = 10
        period_seconds        = 10
        timeout_seconds       = 5
        failure_threshold     = 3
      }

      env {
        key   = "DATABASE_URL"
        value = local.runtime_url
        type  = "SECRET"
        scope = "RUN_TIME"
      }
      env {
        key   = "DATA_ENCRYPTION_KEY"
        value = var.data_encryption_key
        type  = "SECRET"
        scope = "RUN_TIME"
      }
      env {
        key   = "APP_ORIGIN"
        value = local.origin
        scope = "RUN_TIME"
      }
      # App Platform's load balancer adds X-Forwarded-For: trust one hop, so rate limits
      # count visitors rather than the balancer.
      env {
        key   = "TRUST_PROXY_HOPS"
        value = "1"
        scope = "RUN_TIME"
      }
      # App Platform also sets do-connecting-ip to the visitor's address and overwrites any
      # value the visitor sent; per-client limits key on it (ADR-093).
      env {
        key   = "CLIENT_IP_HEADER"
        value = "do-connecting-ip"
        scope = "RUN_TIME"
      }
      env {
        key   = "OIDC_ISSUER"
        value = var.oidc_issuer
        scope = "RUN_TIME"
      }
      env {
        key   = "OIDC_CLIENT_ID"
        value = var.oidc_client_id
        scope = "RUN_TIME"
      }
      env {
        key   = "OIDC_CLIENT_SECRET"
        value = var.oidc_client_secret
        type  = "SECRET"
        scope = "RUN_TIME"
      }
      env {
        key   = "OIDC_REDIRECT_URI"
        value = "${local.origin}/api/v1/auth/callback"
        scope = "RUN_TIME"
      }
      env {
        key   = "METRICS_TOKEN"
        value = var.metrics_token
        type  = "SECRET"
        scope = "RUN_TIME"
      }
      dynamic "env" {
        for_each = local.partner_test_env
        content {
          key   = env.key
          value = env.value
          scope = "RUN_TIME"
        }
      }
      dynamic "env" {
        for_each = local.easypos_on ? [1] : []
        content {
          key   = "EASYPOS_PRIVATE_KEY"
          value = var.easypos_private_key
          type  = "SECRET"
          scope = "RUN_TIME"
        }
      }

      alert {
        rule     = "CPU_UTILIZATION"
        operator = "GREATER_THAN"
        value    = 80
        window   = "TEN_MINUTES"
        destinations {
          emails = var.alert_emails
        }
      }
      alert {
        rule     = "MEM_UTILIZATION"
        operator = "GREATER_THAN"
        value    = 85
        window   = "TEN_MINUTES"
        destinations {
          emails = var.alert_emails
        }
      }
      alert {
        rule     = "RESTART_COUNT"
        operator = "GREATER_THAN"
        value    = 2
        window   = "FIVE_MINUTES"
        destinations {
          emails = var.alert_emails
        }
      }
    }
  }
}

# External uptime probe of the readiness endpoint (database round trip) from Southeast Asia.
resource "digitalocean_uptime_check" "ready" {
  count   = var.app_enabled ? 1 : 0
  name    = "${var.name_prefix}-ready"
  target  = "${local.origin}/api/v1/health/ready"
  type    = "https"
  regions = ["se_asia", "us_west"]
}

resource "digitalocean_uptime_alert" "down" {
  count      = var.app_enabled ? 1 : 0
  name       = "${var.name_prefix}-down"
  check_id   = digitalocean_uptime_check.ready[0].id
  type       = "down"
  period     = "2m"
  comparison = "greater_than"
  threshold  = 0
  notifications {
    email = var.alert_emails
  }
}

resource "digitalocean_uptime_alert" "latency" {
  count      = var.app_enabled ? 1 : 0
  name       = "${var.name_prefix}-latency"
  check_id   = digitalocean_uptime_check.ready[0].id
  type       = "latency"
  threshold  = 2000
  comparison = "greater_than"
  period     = "5m"
  notifications {
    email = var.alert_emails
  }
}

resource "digitalocean_uptime_alert" "certificate" {
  count      = var.app_enabled ? 1 : 0
  name       = "${var.name_prefix}-certificate"
  check_id   = digitalocean_uptime_check.ready[0].id
  type       = "ssl_expiry"
  threshold  = 14
  comparison = "less_than"
  period     = "1h"
  notifications {
    email = var.alert_emails
  }
}
