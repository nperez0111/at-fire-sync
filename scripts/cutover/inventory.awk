# Compare the scope, account bindings and exact exceptions, allowing conversion
# outcomes and staging metrics to change between check and ready.
NR == 1 { if ($0 != "live-batches 0") exit 1; next }
NR == 2 && NF == 10 && $1 == "inventory-v1" && $2 == mode && $3 == "all" &&
  $5 == "links" && $6 ~ /^[1-9][0-9]*$/ && $7 == "journals" && $8 == "0" &&
  $9 == "resets" && $10 == "0" {
  count = $6
  print "scope", $4
  next
}
NF == 5 && $2 == "binding" && $4 == "journal" && $5 == "false" && !($1 in links) {
  links[$1] = $3
  next
}
$1 in links && $2 ~ /^\{/ { next }
$1 in links && !($1 in outcomes) {
  if (NF == 3 && $2 == "deferred" && $3 ~ /^(missing-grant|missing-scope)$/) {
    outcomes[$1] = $3
    next
  }
  if (NF == 2 && ($2 == "current" || (mode == "check" && $2 == "ready"))) {
    outcomes[$1] = "included"
    next
  }
}
{ exit 1 }
END {
  if (!count || length(links) != count || length(outcomes) != count) exit 1
  for (id in links) print id, links[id], outcomes[id]
}
