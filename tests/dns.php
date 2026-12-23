<?php

namespace App\Personal;

/**
 * Stands in for the DNS of an attacker: these names answer with a public address. Loaded before any test runs, because
 * PHP keeps the function that a call found the first time.
 */
function gethostbynamel(string $host): array|false
{
    return in_array($host, ['calendar.example', '%61.calendar.example', 'ä.calendar.example'], true) ? ['203.0.114.10'] : \gethostbynamel($host);
}
