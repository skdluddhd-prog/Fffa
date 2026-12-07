variable "tenancy_ocid" {
  type        = string
  description = "OCI Tenancy OCID"
}

variable "user_ocid" {
  type        = string
  description = "OCI User OCID"
}

variable "fingerprint" {
  type        = string
  description = "OCI API key fingerprint"
}

variable "private_key_path" {
  type        = string
  description = "Path to OCI private API PEM key"
}

variable "region" {
  type        = string
  default     = "us-ashburn-1"
  description = "OCI home region"
}

variable "compartment_ocid" {
  type        = string
  description = "OCI Compartment OCID"
}

variable "subnet_ocid" {
  type        = string
  description = "Existing VCN public subnet OCID"
}

variable "golden_image_ocid" {
  type        = string
  description = "Custom Golden Image OCID containing configured OS, orchestrator, and runner"
}

variable "ssh_public_key" {
  type        = string
  description = "SSH public key for Ubuntu access"
}

variable "instance_name" {
  type        = string
  default     = "kestrel-orchestrator-clone"
  description = "Display name for the cloned VM instance"
}

variable "ad_index" {
  type        = number
  default     = 0
  description = "Availability domain index"
}

variable "ocpus" {
  type        = number
  default     = 2
  description = "Always Free Ampere A1 OCPUs (max 4 total across free tier)"
}

variable "memory_in_gbs" {
  type        = number
  default     = 12
  description = "Always Free Ampere A1 memory in GB (max 24 GB total across free tier)"
}

variable "boot_volume_size_in_gbs" {
  type        = number
  default     = 50
  description = "Boot volume size in GB"
}

# Optional Cross-Provider Backup (Google Cloud e2-micro Always Free)
variable "enable_gcp_backup" {
  type        = bool
  default     = false
  description = "Set true to also provision an Always Free GCP e2-micro backup node"
}

variable "gcp_project_id" {
  type        = string
  default     = ""
  description = "Google Cloud Project ID (when enable_gcp_backup = true)"
}

variable "gcp_region" {
  type        = string
  default     = "us-central1"
  description = "GCP Always Free eligible region (us-central1, us-west1, us-east1)"
}

variable "gcp_zone" {
  type        = string
  default     = "us-central1-a"
  description = "GCP zone for e2-micro backup node"
}
