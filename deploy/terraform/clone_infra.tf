terraform {
  required_version = ">= 1.6.0"

  required_providers {
    oci = {
      source  = "oracle/oci"
      version = "~> 6.0"
    }
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}

provider "oci" {
  tenancy_ocid     = var.tenancy_ocid
  user_ocid        = var.user_ocid
  fingerprint      = var.fingerprint
  private_key_path = var.private_key_path
  region           = var.region
}

data "oci_identity_availability_domains" "ads" {
  compartment_id = var.tenancy_ocid
}

resource "oci_core_instance" "kestrel_clone" {
  availability_domain = data.oci_identity_availability_domains.ads.availability_domains[var.ad_index].name
  compartment_id      = var.compartment_ocid
  display_name        = var.instance_name
  shape               = "VM.Standard.A1.Flex"

  shape_config {
    ocpus         = var.ocpus
    memory_in_gbs = var.memory_in_gbs
  }

  source_details {
    source_type             = "image"
    source_id               = var.golden_image_ocid
    boot_volume_size_in_gbs = var.boot_volume_size_in_gbs
  }

  create_vnic_details {
    subnet_id        = var.subnet_ocid
    assign_public_ip = true
    display_name     = "${var.instance_name}-vnic"
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data = base64encode(<<-EOF
      #!/bin/bash
      set -euo pipefail
      if systemctl list-unit-files | grep -q kestrel-orchestrator.service; then
        systemctl restart kestrel-orchestrator.service || true
      fi
    EOF
    )
  }
}

output "cloned_instance_id" {
  description = "OCID of the cloned OCI ARM VM instance"
  value       = oci_core_instance.kestrel_clone.id
}

output "cloned_public_ip" {
  description = "Public IP address of the cloned OCI VM"
  value       = oci_core_instance.kestrel_clone.public_ip
}

output "cloned_private_ip" {
  description = "Private IP address of the cloned OCI VM"
  value       = oci_core_instance.kestrel_clone.private_ip
}
