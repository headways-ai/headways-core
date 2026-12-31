{{- define "api.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "api.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := include "api.name" . -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "api.labels" -}}
app.kubernetes.io/name: {{ include "api.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: api
app.kubernetes.io/part-of: {{ .Values.partOf | default .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "api.selectorLabels" -}}
app.kubernetes.io/name: {{ include "api.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "api.image" -}}
{{- $repo := .Values.image.repository | default "" | toString | trim -}}
{{- $digest := .Values.image.digest | default "" | toString | trim -}}
{{- if not $repo -}}
{{- fail "image.repository is required" -}}
{{- end -}}
{{- if contains "@" $repo -}}
{{- fail "image.repository must not include a tag or digest; use image.digest" -}}
{{- end -}}
{{- if not $digest -}}
{{- fail "image.digest is required" -}}
{{- end -}}
{{- if not (regexMatch "^sha256:[0-9a-f]{64}$" $digest) -}}
{{- fail "image.digest must be an immutable sha256:<64 lowercase hex> digest" -}}
{{- end -}}
{{- printf "%s@%s" $repo $digest -}}
{{- end -}}

{{- define "api.serviceAccountName" -}}
{{- if .Values.serviceAccount.name -}}
{{- .Values.serviceAccount.name -}}
{{- else if .Values.serviceAccount.create -}}
{{- include "api.fullname" . -}}
{{- else -}}
{{- fail "serviceAccount.name is required when serviceAccount.create is false" -}}
{{- end -}}
{{- end -}}

{{- define "api.validateNetworkPolicyPeers" -}}
{{- range $peer := . -}}
{{- if not (kindIs "map" $peer) -}}
{{- fail "networkPolicy ingressPeers must be objects" -}}
{{- end -}}
{{- if hasKey $peer "ipBlock" -}}
{{- if not (and (kindIs "map" $peer.ipBlock) $peer.ipBlock.cidr) -}}
{{- fail "networkPolicy ipBlock peers require ipBlock.cidr" -}}
{{- end -}}
{{- else if not (or (hasKey $peer "namespaceSelector") (hasKey $peer "podSelector")) -}}
{{- fail "networkPolicy ingressPeers must specify ipBlock, namespaceSelector, or podSelector" -}}
{{- end -}}
{{- end -}}
{{- end -}}
