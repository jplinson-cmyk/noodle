<?php

namespace App\Enums;

enum Availability: string
{
    use HasLabel;

    case Hidden = 'hidden';
    case NotYetOpen = 'not_yet_open';
    case Restricted = 'restricted'; // may be seen, not opened: see Activity::access()
    case Open = 'open';
    case Closed = 'closed';
}
