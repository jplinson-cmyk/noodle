<?php

namespace App\Courses;

class EnrolmentKey
{
    /** No letters or digits that are easily mistaken for each other. */
    private const CHARACTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

    public static function generate(): string
    {
        $key = '';

        for ($i = 0; $i < 8; $i++) {
            $key .= self::CHARACTERS[random_int(0, strlen(self::CHARACTERS) - 1)];
        }

        return $key;
    }
}
