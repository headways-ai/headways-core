variable "project_id" {
  description = "Project ID"
  type        = string
}

variable "buckets" {
  description = "Buckets to create"
  type = map(object({
    location                    = string
    storage_class               = optional(string, "STANDARD")
    uniform_bucket_level_access = optional(bool, true)
    versioning                  = optional(bool, true)
    force_destroy               = optional(bool, false)
    labels                      = optional(map(string), {})
    iam_members = optional(list(object({
      role   = string
      member = string
    })), [])
    cors = optional(list(object({
      origin          = list(string)
      method          = list(string)
      response_header = optional(list(string), [])
      max_age_seconds = optional(number, 3600)
    })), [])
    lifecycle_rules = optional(list(object({
      action = object({
        type          = string
        storage_class = optional(string)
      })
      condition = object({
        age                        = optional(number)
        created_before             = optional(string)
        with_state                 = optional(string)
        matches_prefix             = optional(list(string))
        matches_suffix             = optional(list(string))
        num_newer_versions         = optional(number)
        custom_time_before         = optional(string)
        days_since_custom_time     = optional(number)
        days_since_noncurrent_time = optional(number)
      })
    })), [])
  }))
}
