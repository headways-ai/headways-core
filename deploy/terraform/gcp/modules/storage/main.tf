resource "google_storage_bucket" "this" {
  for_each = var.buckets

  project                     = var.project_id
  name                        = each.key
  location                    = each.value.location
  storage_class               = each.value.storage_class
  uniform_bucket_level_access = each.value.uniform_bucket_level_access
  force_destroy               = each.value.force_destroy
  labels                      = each.value.labels

  versioning {
    enabled = each.value.versioning
  }

  dynamic "cors" {
    for_each = each.value.cors
    content {
      origin          = cors.value.origin
      method          = cors.value.method
      response_header = cors.value.response_header
      max_age_seconds = cors.value.max_age_seconds
    }
  }

  dynamic "lifecycle_rule" {
    for_each = each.value.lifecycle_rules
    content {
      action {
        type          = lifecycle_rule.value.action.type
        storage_class = try(lifecycle_rule.value.action.storage_class, null)
      }
      condition {
        age                        = try(lifecycle_rule.value.condition.age, null)
        created_before             = try(lifecycle_rule.value.condition.created_before, null)
        with_state                 = try(lifecycle_rule.value.condition.with_state, null)
        matches_prefix             = try(lifecycle_rule.value.condition.matches_prefix, [])
        matches_suffix             = try(lifecycle_rule.value.condition.matches_suffix, [])
        num_newer_versions         = try(lifecycle_rule.value.condition.num_newer_versions, null)
        custom_time_before         = try(lifecycle_rule.value.condition.custom_time_before, null)
        days_since_custom_time     = try(lifecycle_rule.value.condition.days_since_custom_time, null)
        days_since_noncurrent_time = try(lifecycle_rule.value.condition.days_since_noncurrent_time, null)
      }
    }
  }
}

locals {
  bucket_iam_members = flatten([
    for bucket_name, bucket in var.buckets : [
      for iam in bucket.iam_members : {
        bucket = bucket_name
        role   = iam.role
        member = iam.member
        key    = "${bucket_name}-${replace(iam.role, "/", "_")}-${replace(replace(iam.member, ":", "_"), "/", "_")}"
      }
    ]
  ])
}

resource "google_storage_bucket_iam_member" "this" {
  for_each = { for iam in local.bucket_iam_members : iam.key => iam }

  bucket = google_storage_bucket.this[each.value.bucket].name
  role   = each.value.role
  member = each.value.member
}
