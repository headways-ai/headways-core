variable "project_id" {
  description = "Clean GCP project ID"
  type        = string
}

variable "region" {
  description = "GCP region for the reference deployment"
  type        = string
  default     = "us-central1"
}

variable "network_name" {
  description = "Operator-owned VPC name"
  type        = string
  default     = "headways-reference"
}

variable "cluster_name" {
  description = "Operator-owned GKE cluster name"
  type        = string
  default     = "headways-reference"
}

variable "subnet_cidr_range" {
  description = "Primary subnet CIDR"
  type        = string
  default     = "10.10.0.0/24"
}

variable "pods_cidr_range" {
  description = "GKE pods secondary range"
  type        = string
  default     = "10.20.0.0/14"
}

variable "services_cidr_range" {
  description = "GKE services secondary range"
  type        = string
  default     = "10.24.0.0/20"
}

variable "node_machine_type" {
  description = "Machine type for the general GKE node pool"
  type        = string
  default     = "e2-standard-4"
}

variable "node_min_count" {
  description = "Minimum nodes per zone"
  type        = number
  default     = 2
}

variable "node_max_count" {
  description = "Maximum nodes per zone"
  type        = number
  default     = 12
}

variable "database_instance_name" {
  description = "Cloud SQL instance name"
  type        = string
  default     = "headways-reference-db"
}

variable "database_tier" {
  description = "Cloud SQL machine tier"
  type        = string
  default     = "db-custom-2-8192"
}

variable "database_disk_size_gb" {
  description = "Cloud SQL disk size"
  type        = number
  default     = 50
}

variable "database_name" {
  description = "Application database name"
  type        = string
  default     = "headways"
}

variable "database_user" {
  description = "Application database user"
  type        = string
  default     = "headways"
}

variable "repository_id" {
  description = "Artifact Registry repository ID"
  type        = string
  default     = "headways"
}

variable "workspace_bucket_name" {
  description = "Globally unique customer-owned workspace bucket name"
  type        = string
}

variable "backup_bucket_name" {
  description = "Globally unique customer-owned backup bucket name"
  type        = string
}
