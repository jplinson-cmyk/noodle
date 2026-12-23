<?php

namespace App\Support;

use App\Models\User;

/** Small choices a person makes on screen. Anything can be stored that JSON can hold; validate it before calling set(). */
final class Preferences
{
    /** Reads the loaded relation, so many questions about one person cost one query. */
    public static function get(User $u, string $key, mixed $default = null): mixed
    {
        $row = $u->preferences->firstWhere('name', $key);

        return $row === null ? $default : $row->value;
    }

    public static function set(User $u, string $key, mixed $value): void
    {
        $u->preferences()->updateOrCreate(['name' => $key], ['value' => $value]);
        $u->unsetRelation('preferences');
    }
}
