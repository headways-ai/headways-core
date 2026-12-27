variable "project_id" {
  description = "GCP project ID"
  type        = string
}

variable "region" {
  description = "Region for regional subnetworks"
  type        = string
}

variable "name" {
  description = "Name of the VPC network"
  type        = string
}

variable "description" {
  description = "Optional description for the VPC"
  type        = string
  default     = "Core dedicated network"
}

variable "routing_mode" {
  description = "VPC routing mode"
  type        = string
  default     = "REGIONAL"
}

variable "subnet_name" {
  description = "Primary subnetwork name"
  type        = string
}

variable "subnet_cidr_range" {
  description = "CIDR range for the primary subnet"
  type        = string
}

variable "pods_secondary_range" {
  description = "Secondary range for pod IPs"
  type = object({
    name = string
    cidr = string
  })
  default = null
}

variable "services_secondary_range" {
  description = "Secondary range for services"
  type = object({
    name = string
    cidr = string
  })
  default = null
}

variable "enable_flow_logs" {
  description = "Enable VPC flow logs on the primary subnet"
  type        = bool
  default     = true
}

# Defaults tuned for cost: 5-sec/0.5 sampling was ~10% of Cloud Logging volume.
# 15-min aggregation + 0.1 sampling keeps coarse traffic visibility at a fraction
# of the ingestion. Raise temporarily when actively debugging network flows.
variable "flow_logs_aggregation_interval" {
  description = "VPC flow log aggregation interval"
  type        = string
  default     = "INTERVAL_15_MIN"
}

variable "flow_logs_sampling" {
  description = "VPC flow log sampling rate (0.0-1.0)"
  type        = number
  default     = 0.1
}

variable "flow_logs_metadata" {
  description = "VPC flow log metadata inclusion"
  type        = string
  default     = "INCLUDE_ALL_METADATA"
}

variable "enable_private_service_access" {
  description = "Enable Private Service Access for managed services like Cloud SQL"
  type        = bool
  default     = false
}

variable "private_service_access_range_name" {
  description = "Name of the reserved range for Private Service Access"
  type        = string
  default     = "private-service-access"
}

variable "private_service_access_prefix_length" {
  description = "Prefix length for the Private Service Access range"
  type        = number
  default     = 16
}

variable "enable_cloud_nat" {
  description = "Create a Cloud Router and Cloud NAT for private-node egress. NAT covers the primary subnet's node and pod ranges."
  type        = bool
  default     = false
}

variable "nat_ip_name" {
  description = "Name of the static regional IP reserved for NAT. Defaults to '<name>-nat-ip'."
  type        = string
  default     = null
}

variable "enable_ci_runner_firewall" {
  description = "Create the tag-scoped allow+deny pair that closes internet ingress to public CI runner nodes."
  type        = bool
  default     = false
}

variable "ci_runner_tag" {
  description = "Network tag applied to public CI node pools; the firewall rules target it."
  type        = string
  default     = "ci-runner-node"
}
