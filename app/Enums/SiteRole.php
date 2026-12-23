<?php

namespace App\Enums;

enum SiteRole: string
{
    use HasLabel;

    case Admin = 'admin';
    case Manager = 'manager';
    case Member = 'member';
}
