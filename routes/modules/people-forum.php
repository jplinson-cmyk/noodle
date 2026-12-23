<?php

use App\Livewire\Admin\AuditLog;
use App\Livewire\Admin\CategoryManager;
use App\Livewire\Admin\SiteSettings;
use App\Livewire\Admin\UserCreate;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Admin\UserList;
use App\Livewire\Forums\CreateDiscussion;
use App\Livewire\Forums\DiscussionThread;
use App\People\InvitationController;
use Illuminate\Support\Facades\Route;

Route::livewire('/admin/users', UserList::class)->name('admin.users.index');
Route::livewire('/admin/users/create', UserCreate::class)->name('admin.users.create');
Route::livewire('/admin/users/{user}', UserEdit::class)->name('admin.users.edit');
Route::livewire('/admin/categories', CategoryManager::class)->name('admin.categories');
Route::livewire('/admin/settings', SiteSettings::class)->name('admin.settings');
Route::livewire('/admin/audit', AuditLog::class)->name('admin.audit');

Route::livewire('/activities/{activity}/discussions/create', CreateDiscussion::class)->name('forums.create');
Route::livewire('/discussions/{discussion}', DiscussionThread::class)->name('forums.discussion');

// An invited person has no password yet, so these two are for signed-out visitors. The signed link is the proof.
Route::withoutMiddleware(['auth', 'verified', 'active'])->middleware(['guest', 'throttle:20,1'])->group(function () {
    Route::get('/invitations/{user}/{key}', [InvitationController::class, 'show'])->whereNumber('user')->name('invitations.show');
    Route::post('/invitations/{user}/{key}', [InvitationController::class, 'store'])->whereNumber('user');
});
