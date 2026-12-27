output "repository" {
  description = "Repository resource"
  value       = google_artifact_registry_repository.this.repository_id
}

output "resource_id" {
  description = "Full resource name"
  value       = google_artifact_registry_repository.this.id
}
