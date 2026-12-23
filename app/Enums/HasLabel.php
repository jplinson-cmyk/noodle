<?php

namespace App\Enums;

use Illuminate\Support\Str;

trait HasLabel
{
    /** "NotYetOpen" becomes "Not yet open". */
    public function label(): string
    {
        return Str::ucfirst(Str::lower(Str::headline($this->name)));
    }
}
