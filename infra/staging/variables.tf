# Account-bound values have no default: Terraform asks for them or reads terraform.tfvars
# (git-ignored). terraform.tfvars.example lists them with fake placeholders.

variable "do_token" {
  description = "DigitalOcean personal access token (Vily's account, scoped to this project)."
  type        = string
  sensitive   = true
}

variable "registry_name" {
  description = "Container registry name; globally unique in DigitalOcean, one registry per account."
  type        = string
}

variable "staging_domain" {
  description = "Staging host name, e.g. staging.<your domain>. APP_ORIGIN becomes https://<this>."
  type        = string
}

variable "dns_zone" {
  description = "Domain managed in DigitalOcean DNS that contains staging_domain, or \"\" to create the CNAME yourself."
  type        = string
}

variable "alert_emails" {
  description = "On-call addresses for app and uptime alerts; app alerts need DigitalOcean team members."
  type        = list(string)
}

variable "operator_cidrs" {
  description = "Operator public IPs (x.x.x.x/32) allowed to reach the database for bootstrap, restore drill and release switch. Use [] outside those windows."
  type        = list(string)
  validation {
    condition     = alltrue([for c in var.operator_cidrs : can(cidrhost(c, 0)) && endswith(c, "/32")])
    error_message = "operator_cidrs takes single addresses as x.x.x.x/32."
  }
}

variable "oidc_issuer" {
  description = "Staging OIDC issuer (https). Waits on the identity broker (ADR-050) or a staging OIDC client."
  type        = string
}

variable "oidc_client_id" {
  description = "Staging OIDC client id."
  type        = string
}

variable "oidc_client_secret" {
  description = "Staging OIDC client secret."
  type        = string
  sensitive   = true
}

variable "migrator_db_password" {
  description = "Password of eti_migrator, chosen at role bootstrap (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "runtime_db_password" {
  description = "Password of eti_runtime, chosen at role bootstrap (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "gov_job_db_password" {
  description = "Password of eti_gov_job (nightly government count job), chosen in bootstrap-gov-job.sql (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "notify_job_db_password" {
  description = "Password of eti_notify_job (notification delivery worker, ADR-096), chosen in bootstrap-notify-job.sql (openssl rand -hex 32)."
  type        = string
  sensitive   = true
}

variable "gov_rollup_hour" {
  description = "Hour of the day in Vientiane (UTC+7) the government count job runs; owner decision 7 December 2026: nightly."
  type        = number
  default     = 2
  validation {
    condition     = var.gov_rollup_hour >= 0 && var.gov_rollup_hour <= 23 && floor(var.gov_rollup_hour) == var.gov_rollup_hour
    error_message = "Use a whole hour from 0 to 23."
  }
}

variable "data_encryption_key" {
  description = "32-byte base64 DATA_ENCRYPTION_KEY for staging only (openssl rand -base64 32). Losing it makes staging payloads unrecoverable."
  type        = string
  sensitive   = true
}

variable "metrics_token" {
  description = "METRICS_TOKEN, at least 32 characters (openssl rand -hex 32)."
  type        = string
  sensitive   = true
  validation {
    condition     = length(var.metrics_token) >= 32
    error_message = "METRICS_TOKEN must be at least 32 characters or the endpoint stays off."
  }
}

# Partner test (ADR-108): off by default. partner_test turns on the simulated purchase on staging;
# the easypos_* values add the EASYPOS sandbox for LaoQR and are given all together or not at all.

variable "partner_test" {
  description = "true = staging runs the simulated purchase so a partner sandbox can be tested. Synthetic data only; no live integration may be on."
  type        = bool
  default     = false
}

variable "easypos_base_url" {
  description = "EASYPOS sandbox base URL (https). The production gateway is refused. \"\" = the simulator."
  type        = string
  default     = ""
  validation {
    condition     = var.easypos_base_url == "" || (startswith(var.easypos_base_url, "https://") && !strcontains(lower(var.easypos_base_url), "api.qrlaos.com"))
    error_message = "easypos_base_url must be the https sandbox address, never api.qrlaos.com."
  }
}

variable "easypos_partner_id" {
  description = "Sandbox partner ID from EASYPOS."
  type        = string
  default     = ""
}

variable "easypos_merchant_id" {
  description = "Sandbox merchant ID from EASYPOS."
  type        = string
  default     = ""
}

variable "easypos_private_key" {
  description = "RSA private key of the pair registered with the EASYPOS sandbox, as base64 of the PEM file. Never the production key."
  type        = string
  sensitive   = true
  default     = ""
}

variable "easypos_webhook_ips" {
  description = "Addresses EASYPOS sends sandbox payment notices from."
  type        = list(string)
  default     = []
}

variable "dedicated_egress" {
  description = "true = two fixed outgoing addresses for the app (USD 25/month), only if EASYPOS must allow-list us. Turning it off releases the addresses for good."
  type        = bool
  default     = false
}

# Settings below are not account-bound and have reviewed defaults.

variable "app_enabled" {
  description = "false for the first apply (database and registry only); true once the roles are bootstrapped and the first image is pushed."
  type        = bool
  default     = false
}

variable "region" {
  description = "Database, registry and VPC region."
  type        = string
  default     = "sgp1"
}

variable "app_region" {
  description = "App Platform region slug (Singapore)."
  type        = string
  default     = "sgp"
}

variable "name_prefix" {
  type    = string
  default = "eti-staging"
}

variable "image_repository" {
  type    = string
  default = "eti"
}

variable "image_tag" {
  description = "Moving tag the app deploys; the workflow pushes <git sha> and moves this tag to it."
  type        = string
  default     = "staging"
}

variable "app_instance_size" {
  type    = string
  default = "apps-s-1vcpu-1gb"
}

variable "database_size" {
  type    = string
  default = "db-s-1vcpu-1gb"
}

variable "vpc_ip_range" {
  type    = string
  default = "10.130.0.0/20"
}
