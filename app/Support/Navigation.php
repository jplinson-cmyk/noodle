<?php

namespace App\Support;

use App\Models\Course;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Route;

/**
 * Menus. Modules add items in app/Modules/{Name}/register.php: label, route, icon, order and `can`.
 * An item's `can` is null, a gate name, or a list such as ['viewAny', User::class].
 */
final class Navigation
{
    /** @return list<array<string, mixed>> the main links of the top bar: label, url, current */
    public static function primary(?User $user): array
    {
        $links = ['home' => __('Home')];

        if ($user) {
            $links['dashboard'] = __('Dashboard');

            if (Settings::get('my_courses_enabled')) {
                $links['my.courses'] = __('My courses');
            }

            if ($admin = self::adminRoute($user)) {
                $links[$admin] = __('Site administration');
            }
        }

        return collect($links)->map(fn (string $label, string $route) => [
            'label' => $label,
            'url' => route($route),
            'current' => request()->routeIs($route, ...match (true) {
                str_starts_with($route, 'admin.') => ['admin.*'],
                $route === 'my.courses' => ['courses.*', 'activities.*'],
                default => [],
            }),
        ])->values()->all();
    }

    /** @return list<array<string, mixed>> the menu under the person's name. Order 100 and up sits below a line. */
    public static function userMenu(User $user): array
    {
        return self::items('user_menu', $user);
    }

    /** @return list<array<string, mixed>> pages of Site administration, each with its tab and group */
    public static function admin(User $user): array
    {
        return self::items('admin', $user);
    }

    /** @return list<array<string, mixed>> */
    public static function course(Course $course, User $user): array
    {
        return self::items('course_nav', $user, $course);
    }

    /** @return list<array<string, mixed>> */
    public static function courseReports(Course $course, User $user): array
    {
        return self::items('course_reports', $user, $course);
    }

    /** @return list<array<string, mixed>> */
    private static function items(string $key, User $user, ?Course $course = null): array
    {
        $gate = Gate::forUser($user);

        return collect(Modules::get($key))
            ->filter(fn (array $item) => Route::has($item['route']))
            ->filter(fn (array $item) => match (true) {
                ($item['can'] ?? null) === null => true,
                $course !== null => $gate->allows($item['can'], $course),
                default => $gate->allows(...(array) $item['can']),
            })
            ->sortBy('order')
            ->values()
            ->all();
    }

    private static function adminRoute(User $user): ?string
    {
        return $user->managesSite() ? 'admin.index' : null;
    }
}
