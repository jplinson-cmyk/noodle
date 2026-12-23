<?php

namespace App\Accounts;

use App\Enums\CourseRole;
use App\Models\Enrolment;
use App\Models\User;
use App\Settings\Settings;

/** Who has to use two-step sign-in. Fortify stores the secret and checks the codes. */
final class TwoStep
{
    public const POLICIES = [
        'optional' => 'Nobody has to, everyone may',
        'staff' => 'Administrators, managers, teachers and assistants have to',
        'everyone' => 'Everyone has to',
    ];

    public static function requiredFor(User $user): bool
    {
        return match (Settings::get('two_factor_policy')) {
            'everyone' => true,
            'staff' => $user->managesSite() || $user->enrolments->contains(
                fn (Enrolment $enrolment) => $enrolment->role !== CourseRole::Student && $enrolment->isCurrent(),
            ),
            default => false,
        };
    }
}
