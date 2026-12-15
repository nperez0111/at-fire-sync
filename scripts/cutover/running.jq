# Input: Docker's list of running containers on the production Compose endpoint.
map(select(.Labels["com.docker.compose.project"] == env.PROJECT and
           .Labels["com.docker.compose.service"] == "sync")) |
length == 1 and (.[0] |
  .State == "running" and (.Status | endswith("(healthy)")) and
  .Image == ($candidate[0].image + "@" + $candidate[0].digest) and
  (.ImageID == $candidate[0].amd64 or .ImageID == $candidate[0].arm64) and
  .Labels["org.opencontainers.image.revision"] == $candidate[0].sha)
