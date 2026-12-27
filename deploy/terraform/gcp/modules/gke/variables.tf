variable "project_id" {
  description = "GCP project for the cluster"
  type        = string
}

variable "location" {
  description = "Regional or zonal location for the cluster"
  type        = string
}

variable "cluster_name" {
  description = "Name of the GKE cluster"
  type        = string
}

variable "network" {
  description = "Self link of the VPC network"
  type        = string
}

variable "subnetwork" {
  description = "Self link of the subnetwork"
  type        = string
}

variable "pods_secondary_range_name" {
  description = "Secondary range name for pod IPs"
  type        = string
}

variable "services_secondary_range_name" {
  description = "Secondary range name for services"
  type        = string
}

variable "release_channel" {
  description = "GKE release channel"
  type        = string
  default     = "REGULAR"
}

variable "enable_private_endpoint" {
  description = "Private control plane endpoint"
  type        = bool
  default     = false
}

variable "enable_private_nodes" {
  description = "Nodes get no external IP (requires Cloud NAT for egress). Independent of the control-plane endpoint's privacy."
  type        = bool
  default     = false
}

variable "master_cidr_block" {
  description = "CIDR block for private control plane"
  type        = string
  default     = null
}

variable "node_pools" {
  description = "Map of node pool definitions"
  type = map(object({
    machine_type = string
    # Per-zone limits (GKE's min_node_count/max_node_count). Mutually exclusive
    # with the total_* pair below; set exactly one pair per pool.
    min_node_count = optional(number)
    max_node_count = optional(number)
    # Pool-wide limits across all zones (GKE 1.24.1+). Use these when the floor
    # should be a pool total rather than one node per zone: with 3 zones,
    # min_node_count = 1 costs 3 baseline nodes, total_min_node_count = 2 costs 2.
    total_min_node_count = optional(number)
    total_max_node_count = optional(number)
    disk_size_gb         = optional(number, 100)
    disk_type            = optional(string, "pd-balanced")
    service_account      = string
    labels               = optional(map(string), {})
    tags                 = optional(list(string), [])
    preemptible          = optional(bool, false)
    spot                 = optional(bool, false)
    sandbox_type         = optional(string)
    taints = optional(list(object({
      key    = string
      value  = string
      effect = string
    })), [])
    guest_accelerator = optional(object({
      type  = string
      count = number
    }))
    location_policy = optional(string)
    oauth_scopes    = optional(list(string), ["https://www.googleapis.com/auth/cloud-platform"])
    # Restrict pool to specific zones (regional cluster only). Null = inherit
    # cluster's locations (i.e. all zones in region).
    node_locations = optional(list(string))
    # Null inherits the cluster default; set false only on pools that must stay public.
    enable_private_nodes = optional(bool)
  }))

  # GKE rejects a pool that carries both limit styles, but the failure lands at
  # apply time against a live cluster. Catch the mixed/absent case at plan time.
  validation {
    condition = alltrue([
      for name, pool in var.node_pools :
      (pool.min_node_count != null && pool.max_node_count != null &&
      pool.total_min_node_count == null && pool.total_max_node_count == null) ||
      (pool.total_min_node_count != null && pool.total_max_node_count != null &&
      pool.min_node_count == null && pool.max_node_count == null)
    ])
    error_message = "Each node pool must set either min_node_count + max_node_count (per zone) or total_min_node_count + total_max_node_count (pool-wide), never both and never neither."
  }
}

variable "workload_pool" {
  description = "Workload Identity pool (project_id.svc.id.goog)"
  type        = string
}

variable "default_node_service_account" {
  description = "SA used by the cluster's bootstrap node pool. Avoids needing iam.serviceAccountUser on the Compute default SA."
  type        = string
}

variable "labels" {
  description = "Resource labels applied to the cluster"
  type        = map(string)
  default     = {}
}

variable "node_resource_labels" {
  description = "GCE resource labels applied to every node VM. Vanta reads these off the underlying Compute Engine instances for its required-label check."
  type        = map(string)
  default     = {}
}

variable "enforce_public_pool_tag" {
  description = "Reject a plan when a pool's effective privacy and its ci_runner_tag disagree. Off during migration, on once the target posture is reached."
  type        = bool
  default     = true
}

variable "ci_runner_tag" {
  description = "Network tag marking an approved public CI pool."
  type        = string
  default     = "ci-runner-node"
}
