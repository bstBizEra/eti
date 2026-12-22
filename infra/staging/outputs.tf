output "database_cluster_id" {
  value = digitalocean_database_cluster.main.id
}

output "database_public_host" {
  description = "Host for operator psql, restore drill and release switch (listed operator IPs only)."
  value       = digitalocean_database_cluster.main.host
}

output "database_port" {
  value = digitalocean_database_cluster.main.port
}

output "database_ca_certificate" {
  description = "Save to a file and pass as sslrootcert=<file> in every staging DATABASE_URL."
  value       = data.digitalocean_database_ca.main.certificate
}

output "registry_endpoint" {
  value = digitalocean_container_registry.main.endpoint
}

output "easypos_notice_url" {
  description = "Give this to EASYPOS as our payment notice address (partner test, ADR-108)."
  value       = "${local.origin}/api/v1/payments/webhooks/easypos"
}

output "app_id" {
  description = "GitHub secret STAGING_APP_ID."
  value       = var.app_enabled ? digitalocean_app.staging[0].id : null
}

output "app_default_ingress" {
  description = "Point the staging_domain CNAME here when dns_zone is \"\"."
  value       = var.app_enabled ? digitalocean_app.staging[0].default_ingress : null
}
