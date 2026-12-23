<?php

namespace App\Http\Middleware;

use App\Support\Text;
use Illuminate\Foundation\Http\Middleware\TransformsRequest;

/** On every request, before anything reads it: addresses, forms and Livewire actions. */
class CleanText extends TransformsRequest
{
    protected function transform($key, $value)
    {
        return is_string($value) ? Text::clean($value) : $value;
    }
}
