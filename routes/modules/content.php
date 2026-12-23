<?php

use App\Livewire\Content\ActivityPage;
use App\Livewire\Content\CoursePage;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use Illuminate\Support\Facades\Route;

// Numbers only, so /courses/create still reaches its own page.
Route::whereNumber(['course', 'section', 'activity'])->group(function () {
    Route::livewire('courses/{course}', CoursePage::class)->name('courses.show');
    Route::livewire('courses/{course}/sections/{section}/activities/create/{type}', CreateActivity::class)->name('activities.create');
    Route::livewire('activities/{activity}', ActivityPage::class)->name('activities.show');
    Route::livewire('activities/{activity}/edit', EditActivity::class)->name('activities.edit');
});
