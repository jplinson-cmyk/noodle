<?php

use App\Accounts\DownloadPersonalData;
use App\Accounts\EndOldChallenge;
use App\Accounts\SitePolicies;
use App\Livewire\Accounts\AgreePolicies;
use App\Livewire\Accounts\ChangePassword;
use App\Livewire\Accounts\MoreDetails;
use App\Livewire\Accounts\TwoStepSignIn;
use App\Livewire\Accounts\YourData;
use App\Livewire\Admin\People\Administrators;
use App\Livewire\Admin\People\CohortList;
use App\Livewire\Admin\People\CohortMembers;
use App\Livewire\Admin\People\DataRequests;
use App\Livewire\Admin\People\PolicyAgreements;
use App\Livewire\Admin\People\PolicyForm;
use App\Livewire\Admin\People\PolicyList;
use App\Livewire\Admin\People\ProfileFields;
use App\Livewire\Admin\People\UploadUsers;
use App\Models\User;
use Illuminate\Support\Facades\Route;
use Laravel\Fortify\Http\Controllers\PasswordResetLinkController;
use Laravel\Fortify\Http\Controllers\TwoFactorAuthenticatedSessionController;

Route::livewire('/admin/users/upload', UploadUsers::class)->name('admin.users.upload');
Route::livewire('/admin/cohorts', CohortList::class)->name('admin.cohorts');
Route::livewire('/admin/cohorts/{cohort}', CohortMembers::class)->whereNumber('cohort')->name('admin.cohorts.members');
Route::livewire('/admin/profile-fields', ProfileFields::class)->name('admin.profile-fields');
Route::livewire('/admin/administrators', Administrators::class)->name('admin.administrators');
Route::view('/admin/roles', 'livewire.admin.people.roles')->can('viewAny', User::class)->name('admin.roles');
Route::livewire('/admin/policies', PolicyList::class)->name('admin.policies');
Route::livewire('/admin/policies/create', PolicyForm::class)->name('admin.policies.create');
Route::livewire('/admin/policies/{policy}', PolicyForm::class)->whereNumber('policy')->name('admin.policies.edit');
Route::livewire('/admin/policies/{policy}/agreements', PolicyAgreements::class)->whereNumber('policy')->name('admin.policies.agreements');
Route::livewire('/admin/data-requests', DataRequests::class)->name('admin.data-requests');

// EnsureAccountReady leaves account.* and policies.* open, because it sends people there.
Route::livewire('/account/password', ChangePassword::class)->name('account.password');
Route::livewire('/account/two-step', TwoStepSignIn::class)->middleware('password.confirm')->name('account.two-step');
Route::livewire('/account/details', MoreDetails::class)->name('account.details');
Route::livewire('/account/data', YourData::class)->name('account.data');
Route::get('/account/data/{request}', DownloadPersonalData::class)->whereNumber('request')->name('account.data.download');
Route::livewire('/policies/agree', AgreePolicies::class)->name('policies.agree');

// Visitors read the policies meant for everyone before they make an account. Only active ones are shown.
Route::withoutMiddleware(['auth', 'verified', 'active'])->group(function () {
    Route::get('/policies', fn () => view('livewire.accounts.policies', [
        'policies' => SitePolicies::readable(auth()->user()),
    ]))->name('policies.index');
    Route::get('/policies/{policy}', fn (int $policy) => view('livewire.accounts.policy', [
        'policy' => SitePolicies::readable(auth()->user())->findOrFail($policy),
    ]))->whereNumber('policy')->name('policies.show');

    // The second step of signing in. Fortify puts who it is about in the session after the password was right.
    Route::middleware('guest')->group(function () {
        Route::get('/two-factor-challenge', [TwoFactorAuthenticatedSessionController::class, 'create'])
            ->middleware(EndOldChallenge::class)->name('two-factor.login');
        Route::post('/two-factor-challenge', [TwoFactorAuthenticatedSessionController::class, 'store'])
            ->middleware(['throttle:two-factor', EndOldChallenge::class])->name('two-factor.login.store');
        // Fortify's own route again, with a limit.
        Route::post('/forgot-password', [PasswordResetLinkController::class, 'store'])->middleware('throttle:password-link')->name('password.email');
    });
});
