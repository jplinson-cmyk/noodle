<?php

use App\Accounts\DataRequests;
use App\Accounts\EndOldChallenge;
use App\Accounts\EnsureAccountReady;
use App\Accounts\Erasure;
use App\Enums\SiteRole;
use App\Models\Cohort;
use App\Models\User;
use App\Notifications\Profile\SignInChanged;
use App\Settings\PasswordPolicy;
use Illuminate\Auth\Events\PasswordReset;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Route;
use Illuminate\Validation\Rules\Password;
use Laravel\Fortify\Events\TwoFactorAuthenticationChallenged;
use Laravel\Fortify\Features;
use Laravel\Fortify\Fortify;
use Livewire\Livewire;

Password::defaults(fn () => PasswordPolicy::rule());

// Fortify's own routes for this stay off: TwoStepSignIn does the setting up, and routes/modules/admin-people.php has the challenge.
config(['fortify.features' => array_values(array_unique([
    ...config('fortify.features'),
    Features::twoFactorAuthentication(['confirm' => true, 'confirmPassword' => true]),
]))]);
Fortify::twoFactorChallengeView(fn () => view('livewire.auth.two-factor-challenge'));
Event::listen(fn (TwoFactorAuthenticationChallenged $event) => EndOldChallenge::remember($event->user));

Route::pushMiddlewareToGroup('web', EnsureAccountReady::class);
Livewire::addPersistentMiddleware([EnsureAccountReady::class]);

Erasure::listen();

// A new password ends an administrator's request for one, whether it was changed on the site or through an emailed link.
// Signing in can hash the same password again, but nobody is signed in yet at that moment, so that does not count.
User::updating(function (User $user): void {
    if ($user->isDirty('password') && Auth::user()?->is($user)) {
        $user->must_change_password = false;
    }
});
User::updated(function (User $user): void {
    if ($user->wasChanged('password') && Auth::user()?->is($user)) {
        // A link that somebody asked for before must not undo the change.
        DB::table('password_reset_tokens')->where('email', $user->email)->delete();
        $user->notify(new SignInChanged(__('Your password was changed')));
    }
});
Event::listen(function (PasswordReset $event): void {
    // The link went to the address on the account, so using it confirms that address.
    $event->user->forceFill(['must_change_password' => false, 'email_verified_at' => $event->user->email_verified_at ?? now()])->save();
    $event->user->notify(new SignInChanged(__('Your password was changed')));
});

return [
    'user_menu' => [
        ['label' => 'Two-step sign-in', 'route' => 'account.two-step', 'icon' => 'lock-closed', 'order' => 110, 'can' => null],
        ['label' => 'Your data', 'route' => 'account.data', 'icon' => 'arrow-down-tray', 'order' => 120, 'can' => null],
    ],
    'admin' => array_map(fn (array $item) => ['tab' => 'Users'] + $item, [
        ['group' => 'Accounts', 'label' => 'Browse list of users', 'route' => 'admin.users.index', 'order' => 10, 'can' => ['viewAny', User::class]],
        ['group' => 'Accounts', 'label' => 'Add a new user', 'route' => 'admin.users.create', 'order' => 20, 'can' => ['create', [User::class, SiteRole::Member]]],
        ['group' => 'Accounts', 'label' => 'Upload users', 'route' => 'admin.users.upload', 'order' => 30, 'can' => ['create', [User::class, SiteRole::Member]]],
        ['group' => 'Accounts', 'label' => 'Cohorts', 'route' => 'admin.cohorts', 'order' => 40, 'can' => ['viewAny', Cohort::class]],
        ['group' => 'Accounts', 'label' => 'User profile fields', 'route' => 'admin.profile-fields', 'order' => 50, 'can' => 'manage-settings'],
        ['group' => 'Permissions', 'label' => 'Site administrators', 'route' => 'admin.administrators', 'order' => 60, 'can' => 'manage-settings'],
        ['group' => 'Permissions', 'label' => 'Roles and what they can do', 'route' => 'admin.roles', 'order' => 70, 'can' => ['viewAny', User::class]],
        ['group' => 'Privacy and policies', 'label' => 'Policies', 'route' => 'admin.policies', 'order' => 80, 'can' => 'manage-settings'],
        ['group' => 'Privacy and policies', 'label' => 'Data requests', 'route' => 'admin.data-requests', 'order' => 85, 'can' => 'manage-settings'],
    ]),
    'schedule' => fn (Schedule $schedule) => $schedule->call(fn () => DataRequests::expire())->daily()->name('Delete old copies of personal data'),
];
