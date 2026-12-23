<?php

namespace App\Quizzes\Formats;

/** "$course$/top/Animals/Birds". A slash in a name is written twice. */
class CategoryPath
{
    /** @return list<string> */
    public static function read(string $path): array
    {
        $names = array_map(
            fn (string $name) => mb_substr(trim(str_replace('//', '/', $name)), 0, 200),
            preg_split('~(?<!/)/(?!/)~', trim($path)),
        );

        return array_slice(array_values(array_filter($names, fn (string $name) => $name !== '' && ! preg_match('/^(\$\w+\$|top)$/', $name))), 0, 10);
    }

    /** @param  list<string>  $names */
    public static function write(array $names): string
    {
        return implode('/', ['$course$', 'top', ...array_map(fn (string $name) => str_replace('/', '//', $name), $names)]);
    }
}
