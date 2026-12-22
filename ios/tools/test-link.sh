#!/bin/zsh
# Builds and runs the smoke test for the local link on this Mac. Fails on any failed check.
set -e
cd "${0:A:h}/../.."
mkdir -p /tmp/recroom-B
swiftc -O ios/Sources/Link/LocalLink.swift ios/Tests/LinkSmoke/main.swift -o /tmp/recroom-B/linktest
/tmp/recroom-B/linktest
