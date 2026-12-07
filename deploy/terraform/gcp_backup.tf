# Parameterized Cross-Cloud Backup Node (Google Cloud e2-micro Always Free)
# Enable by setting enable_gcp_backup = true and providing gcp_project_id.

provider "google" {
  project = var.gcp_project_id != "" ? var.gcp_project_id : null
  region  = var.gcp_region
  zone    = var.gcp_zone
}

resource "google_compute_instance" "kestrel_gcp_backup" {
  count        = var.enable_gcp_backup ? 1 : 0
  name         = "${replace(lower(var.instance_name), "_", "-")}-gcp"
  machine_type = "e2-micro"
  zone         = var.gcp_zone

  boot_disk {
    initialize_params {
      image = "ubuntu-os-cloud/ubuntu-2204-lts"
      size  = 30
    }
  }

  network_interface {
    network = "default"
    access_config {}
  }

  metadata = {
    ssh-keys = "ubuntu:${var.ssh_public_key}"
  }

  metadata_startup_script = <<-EOF
    #!/bin/bash
    set -euo pipefail
    apt-get update -y
    apt-get install -y python3 python3-venv git curl
  EOF
}

output "gcp_backup_public_ip" {
  description = "Public IP of optional GCP e2-micro backup node"
  value       = var.enable_gcp_backup ? google_compute_instance.kestrel_gcp_backup[0].network_interface[0].access_config[0].nat_ip : null
}
