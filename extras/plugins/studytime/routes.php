<?php

use Addons\Studytime\Livewire\CourseReport;
use Addons\Studytime\Livewire\Mine;
use Illuminate\Support\Facades\Route;

Route::livewire('mine', Mine::class)->name('mine');
Route::livewire('courses/{course}', CourseReport::class)->name('course');
