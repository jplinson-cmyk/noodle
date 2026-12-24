<?php

namespace App\Activities;

use App\Models\Activity;
use App\Settings\Settings;
use App\Support\Modules;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

final class ActivityTypes
{
    /** @return array<string, ActivityType> keyed by type key */
    public static function all(): array
    {
        $types = [];

        foreach (Modules::get('activity_types') as $class) {
            $type = app($class);
            $types[$type->key()] = $type;
        }

        return $types;
    }

    /** @return array<string, ActivityType> what can be added: an administrator can turn types off, which leaves existing activities alone */
    public static function offered(): array
    {
        return array_diff_key(self::all(), array_flip(Settings::get('disabled_activity_types')));
    }

    /** The type of an activity that exists. Its add-on may be turned off or gone, and then the page still has to open. */
    public static function for(Activity $activity): ActivityType
    {
        return self::all()[$activity->type] ?? new MissingType($activity->type);
    }

    /** The key can come from a URL, so an unknown one is a 404. */
    public static function get(string $key): ActivityType
    {
        return self::all()[$key] ?? throw new NotFoundHttpException('Unknown activity type.');
    }
}
