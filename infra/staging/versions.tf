# eTravel staging (ADR-049): synthetic data only, DigitalOcean sgp1.
terraform {
  required_version = ">= 1.6.0, < 2.0.0"
  required_providers {
    digitalocean = {
      source = "digitalocean/digitalocean"
      # Minor-pinned; commit .terraform.lock.hcl after the first `terraform init` so every
      # apply uses the same provider build.
      version = "~> 2.55"
    }
  }
  # State holds the database admin password and the app secrets: keep it out of Git
  # (.gitignore) and in an encrypted location only Vily controls. See docs/ENGINEERING.md,
  # "Staging (ADR-049)", step 3.
}

provider "digitalocean" {
  token = var.do_token
}
