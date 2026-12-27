output "cluster_name" {
  value       = google_container_cluster.this.name
  description = "Name of the created cluster"
}

output "cluster_endpoint" {
  value       = google_container_cluster.this.endpoint
  description = "Endpoint of the cluster control plane"
}

output "cluster_ca_certificate" {
  value       = google_container_cluster.this.master_auth[0].cluster_ca_certificate
  description = "CA certificate for kubectl configuration"
  sensitive   = true
}

output "node_pool_names" {
  value = concat(
    [for pool in google_container_node_pool.this : pool.name],
    [for pool in google_container_node_pool.sandboxed : pool.name],
  )
  description = "Node pools attached to the cluster"
}
