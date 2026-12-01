# Security and scope

Custom CLI model modules execute JavaScript with your process's permissions. Run only models you trust. Replay JSON is data; browser import does not execute source code. Offline HTML reports embed recorded states, not model functions, and escape data before embedding it.

A model fingerprint is a change detector, not authentication. Do not use it to establish artifact provenance. Trace states may contain sensitive information supplied by a model; inspect exports before sharing.

Please report security issues through the repository's private vulnerability reporting feature when available. Otherwise open a minimal public issue without exploit details or secrets, requesting a private contact route. This project has no hosted file processing backend and collects no telemetry.
