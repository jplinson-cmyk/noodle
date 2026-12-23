<?php

use App\Livewire\Calendar\MonthCalendar;
use App\Livewire\Home\Dashboard;
use App\Livewire\Notifications\NotificationCentre;
use App\Support\Markdown;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

Route::livewire('dashboard', Dashboard::class)->name('dashboard');
Route::livewire('calendar', MonthCalendar::class)->name('calendar');
Route::livewire('notifications', NotificationCentre::class)->name('notifications.index');

// Used by <x-markdown-editor>. It only returns the sender's own text, with HTML and unsafe links removed.
Route::post('markdown/preview', fn (Request $request) => response(
    Markdown::render($request->validate(['text' => 'nullable|string|max:200000'])['text'] ?? null)->toHtml(),
))->middleware('throttle:60,1')->name('markdown.preview');
