<?php

use Addons\Levels\Livewire\CoursePoints;
use Addons\Levels\Livewire\Settings;
use Illuminate\Support\Facades\Route;

Route::livewire('courses/{course}', CoursePoints::class)->name('course');
Route::livewire('courses/{course}/settings', Settings::class)->name('settings');
