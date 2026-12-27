resource "google_artifact_registry_repository" "this" {
  project       = var.project_id
  location      = var.location
  repository_id = var.repository_id
  description   = var.description
  format        = var.format
  labels        = var.labels

  cleanup_policy_dry_run = var.cleanup_policy_dry_run

  dynamic "cleanup_policies" {
    for_each = var.cleanup_policies
    content {
      id     = cleanup_policies.value.id
      action = cleanup_policies.value.action

      dynamic "condition" {
        for_each = cleanup_policies.value.keep_count == null ? [1] : []
        content {
          tag_state  = cleanup_policies.value.tag_state
          older_than = cleanup_policies.value.older_than
        }
      }

      dynamic "most_recent_versions" {
        for_each = cleanup_policies.value.keep_count == null ? [] : [1]
        content {
          keep_count = cleanup_policies.value.keep_count
        }
      }
    }
  }
}
