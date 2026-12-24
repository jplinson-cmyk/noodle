<?php

namespace App\Addons;

use RuntimeException;

/** The add-on cannot be used. The message is for the administrator who chose it. */
final class BadAddon extends RuntimeException {}
