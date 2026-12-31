{{- define "worker.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "worker.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := include "worker.name" . -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "worker.labels" -}}
app.kubernetes.io/name: {{ include "worker.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: worker
app.kubernetes.io/part-of: {{ .Values.partOf | default .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "worker.selectorLabels" -}}
app.kubernetes.io/name: {{ include "worker.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "worker.image" -}}
{{- $repo := required "image.repository is required" (.Values.image.repository | default "" | toString | trim) -}}
{{- $digest := required "image.digest is required" (.Values.image.digest | default "" | toString | trim) -}}
{{- if contains "@" $repo -}}
{{- fail "image.repository must not include a tag or digest; use image.digest" -}}
{{- end -}}
{{- if not (regexMatch "^sha256:[0-9a-f]{64}$" $digest) -}}
{{- fail "image.digest must be an immutable sha256:<64 lowercase hex> digest" -}}
{{- end -}}
{{- printf "%s@%s" $repo $digest -}}
{{- end -}}

{{- define "worker.serviceAccountName" -}}
{{- if .Values.serviceAccount.name -}}
{{- .Values.serviceAccount.name -}}
{{- else if .Values.serviceAccount.create -}}
{{- include "worker.fullname" . -}}
{{- else -}}
{{- fail "serviceAccount.name is required when serviceAccount.create is false" -}}
{{- end -}}
{{- end -}}

{{- define "worker.validateNetworkPolicyPeers" -}}
{{- range $peer := . -}}
{{- if not (kindIs "map" $peer) -}}
{{- fail "networkPolicy peers must be objects" -}}
{{- end -}}
{{- if hasKey $peer "ipBlock" -}}
{{- if not (and (kindIs "map" $peer.ipBlock) $peer.ipBlock.cidr) -}}
{{- fail "networkPolicy ipBlock peers require ipBlock.cidr" -}}
{{- end -}}
{{- else if not (or (hasKey $peer "namespaceSelector") (hasKey $peer "podSelector")) -}}
{{- fail "networkPolicy peers must specify ipBlock, namespaceSelector, or podSelector" -}}
{{- end -}}
{{- end -}}
{{- end -}}
