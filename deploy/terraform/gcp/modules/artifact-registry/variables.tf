variable "project_id" {
  description = "Project hosting the Artifact Registry repo"
  type        = string
}

variable "location" {
  description = "Region for the repository"
  type        = string
}

variable "repository_id" {
  description = "Repository name"
  type        = string
}

variable "description" {
  description = "Optional description"
  type        = string
  default     = "Core artifact registry"
}

variable "format" {
  description = "Repository format (DOCKER, OCI, etc.)"
  type        = string
  default     = "DOCKER"
}

variable "labels" {
  description = "Labels to apply"
  type        = map(string)
  default     = {}
}

variable "cleanup_policies" {
  description = "Retention rules for stored image versions. Each entry either ages out a tag state (tag_state + older_than) or caps history at N versions (keep_count), never both."
  type = list(object({
    id         = string
    action     = optional(string, "DELETE")
    tag_state  = optional(string)
    older_than = optional(string)
    keep_count = optional(number)
  }))
  default = []

  # The API rejects a policy carrying both a condition and most_recent_versions,
  # and a policy with neither matches nothing — both fail only at apply time.
  validation {
    condition = alltrue([
      for p in var.cleanup_policies :
      (p.keep_count != null) != (p.tag_state != null || p.older_than != null)
    ])
    error_message = "Each cleanup policy needs exactly one of: keep_count (cap history) OR tag_state/older_than (age out a tag state)."
  }
}

variable "cleanup_policy_dry_run" {
  description = "When true, policies report what they would delete without deleting. Flip to false to start reclaiming storage."
  type        = bool
  default     = false
}
