<?php

use App\Livewire\Calendar\Export;
use App\Livewire\Calendar\Imports;
use App\Livewire\My\Courses;
use App\Livewire\My\PrivateFiles;
use App\Livewire\Profile\BadgeAwardPage;
use App\Livewire\Profile\BadgeList;
use App\Livewire\Profile\EditBadge;
use App\Livewire\Profile\MyBadges;
use App\Livewire\Profile\Posts;
use App\Livewire\Profile\Reports;
use App\Livewire\Profile\Sessions;
use App\Livewire\Profile\Show;
use App\Livewire\Settings\CalendarPreferences;
use App\Livewire\Settings\Preferences;
use App\Personal\PrivateFiles as Store;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Route;

Route::livewire('my/courses', Courses::class)->name('my.courses');

Route::livewire('user/preferences', Preferences::class)->name('preferences');
Route::livewire('user/preferences/calendar', CalendarPreferences::class)->name('preferences.calendar');
Route::livewire('user/sessions', Sessions::class)->name('user.sessions');
Route::livewire('user/files', PrivateFiles::class)->name('user.files');
Route::get('user/files/download', fn () => response()->download(Store::zip(Auth::user()), 'private-files.zip')->deleteFileAfterSend())->middleware('throttle:download')->name('user.files.download');
Route::get('user/{user}/edit', fn (string $user) => Auth::id() === (int) $user ? to_route('profile.edit') : to_route('admin.users.edit', $user))->name('user.edit');
Route::livewire('user/reports', Reports::class)->name('user.reports');
Route::livewire('user/{user}/posts', Posts::class)->name('user.posts');
Route::livewire('user/{user?}', Show::class)->name('user.show');

Route::livewire('calendar/export', Export::class)->name('calendar.export');
Route::livewire('calendar/imported', Imports::class)->name('calendar.subscriptions');
// Calendar programs cannot sign in: the secret token in the address is the key.
Route::get('calendar/feed/{token}.ics', [Export::class, 'feed'])->where('token', '[A-Za-z0-9]{40}')
    ->withoutMiddleware(['web', 'auth', 'verified', 'active'])->middleware('throttle:30,1')->name('calendar.feed');

Route::livewire('badges/mine', MyBadges::class)->name('badges.mine');
Route::livewire('badges/{hash}', BadgeAwardPage::class)->where('hash', '[A-Za-z0-9]{40}')->name('badges.show');
Route::livewire('badges/{badge}/edit', EditBadge::class)->whereNumber('badge')->name('badges.edit');
Route::livewire('courses/{course}/badges', BadgeList::class)->name('badges.course');
Route::livewire('courses/{course}/badges/create', EditBadge::class)->name('badges.create');
Route::livewire('admin/badges', BadgeList::class)->name('badges.site');
Route::livewire('admin/badges/create', EditBadge::class)->name('badges.site.create');
