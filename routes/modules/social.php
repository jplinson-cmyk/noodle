<?php

use App\Livewire\Forums\ForumPreferences;
use App\Livewire\Forums\GradeForum;
use App\Livewire\Forums\ReplyForm;
use App\Livewire\Forums\SearchForum;
use App\Livewire\Forums\Subscribers;
use App\Livewire\Messages\MessagePreferences;
use App\Livewire\Messages\Messenger;
use App\Livewire\Notifications\NotificationPreferences;
use Illuminate\Support\Facades\Route;

Route::livewire('/discussions/{discussion}/reply', ReplyForm::class)->name('forums.reply');
Route::livewire('/activities/{activity}/search', SearchForum::class)->name('forums.search');
Route::livewire('/activities/{activity}/grade-people', GradeForum::class)->name('forums.grade');
Route::livewire('/activities/{activity}/subscribers', Subscribers::class)->name('forums.subscribers');

Route::livewire('/messages', Messenger::class)->name('messages.index');
// A link to write to one person. The page checks that the reader may know them.
Route::get('/messages/with/{user}', fn (int $user) => redirect()->route('messages.index', ['user' => $user]))->name('messages.show');
Route::livewire('/messages/{conversation}', Messenger::class)->whereNumber('conversation')->name('messages.conversation');

Route::livewire('/preferences/forum', ForumPreferences::class)->name('preferences.forum');
Route::livewire('/preferences/messaging', MessagePreferences::class)->name('preferences.messaging');
Route::livewire('/preferences/notifications', NotificationPreferences::class)->name('preferences.notifications');
