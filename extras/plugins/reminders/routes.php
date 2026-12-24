<?php

use Addons\Reminders\Livewire\CourseReminders;
use Illuminate\Support\Facades\Route;

Route::livewire('courses/{course}', CourseReminders::class)->name('course');
