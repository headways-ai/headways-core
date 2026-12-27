output "cluster_name" {
  description = "GKE cluster name"
  value       = module.gke.cluster_name
}

output "cluster_endpoint" {
  description = "GKE control plane endpoint"
  value       = module.gke.cluster_endpoint
  sensitive   = true
}

output "database_connection_name" {
  description = "Cloud SQL connection name"
  value       = module.cloud_sql.instance_connection_name
}

output "database_private_ip" {
  description = "Cloud SQL private IP"
  value       = module.cloud_sql.primary_ip_address
}

output "artifact_registry_repository" {
  description = "Artifact Registry repository resource"
  value       = module.artifact_registry.repository
}

output "bucket_names" {
  description = "Customer-owned storage bucket names"
  value       = module.storage.bucket_names
}
