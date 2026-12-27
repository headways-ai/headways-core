variable "project_id" {
  description = "Target GCP project"
  type        = string
}

variable "region" {
  description = "Region for the Cloud SQL instance"
  type        = string
}

variable "instance_name" {
  description = "Name of the Cloud SQL instance"
  type        = string
}

variable "database_version" {
  description = "Database engine/version"
  type        = string
  default     = "POSTGRES_15"
}

variable "tier" {
  description = "Machine tier (e.g. db-custom-2-4096)"
  type        = string
}

variable "disk_size_gb" {
  description = "Disk size in GB"
  type        = number
  default     = 100
}

variable "disk_type" {
  description = "Disk type (PD_SSD or PD_HDD)"
  type        = string
  default     = "PD_SSD"
}

variable "availability_type" {
  description = "REGIONAL or ZONAL"
  type        = string
  default     = "REGIONAL"
}

variable "deletion_protection" {
  description = "Protect instance from deletion"
  type        = bool
  default     = true
}

variable "authorized_networks" {
  description = "Public authorized networks"
  type = list(object({
    name  = string
    value = string
  }))
  default = []
}

variable "private_network" {
  description = "VPC network self link for private IP"
  type        = string
  default     = null
}

variable "enable_public_ip" {
  description = "Enable public IPv4 address for the instance"
  type        = bool
  default     = false
}

variable "database_name" {
  description = "Default database name"
  type        = string
}

variable "database_user" {
  description = "Primary application user"
  type        = string
}

variable "database_user_password_length" {
  description = "Length of generated password"
  type        = number
  default     = 24
}

variable "backup_start_time" {
  description = "HH:MM (UTC) at which the daily automated backup starts"
  type        = string
  default     = "03:00"
}

variable "backup_location" {
  description = "Multi-region or region for backup storage. Use a multi-region (e.g. \"us\", \"eu\") to keep backups geographically separate from the single-region instance."
  type        = string
  default     = "us"
}

variable "retained_backups" {
  description = "Number of daily automated backups to retain"
  type        = number
  default     = 30
}

variable "transaction_log_retention_days" {
  description = "Days of WAL retained for point-in-time recovery (1-7)"
  type        = number
  default     = 7
}

variable "database_flags" {
  description = "List of Cloud SQL database flags to set"
  type = list(object({
    name  = string
    value = string
  }))
  default = []
}

variable "labels" {
  description = "Labels to apply to the Cloud SQL instance"
  type        = map(string)
  default     = {}
}
