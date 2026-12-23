<?php

namespace App\Support;

use App\Models\User;

/**
 * The "Edit mode" switch in the top bar. One flag for the whole session.
 *
 * Everyone may edit their own Dashboard, so this alone never proves that somebody may edit a course:
 * show course controls with EditMode::on() && $user->can('update', $course).
 */
final class EditMode
{
    public static function on(?User $u = null): bool
    {
        return ($u ?? auth()->user()) !== null && session('edit_mode') === true;
    }

    public static function put(bool $on): void
    {
        session(['edit_mode' => $on]);
    }
}
