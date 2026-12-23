<?php

namespace App\Backups;

use RuntimeException;

/** The file cannot be used. The message is for the person who chose it. */
final class BadBackup extends RuntimeException {}
