<?php

use Addons\Checklist\Livewire\Overview;
use Addons\Checklist\Livewire\Student;
use Illuminate\Support\Facades\Route;

Route::livewire('activities/{activity}/overview', Overview::class)->name('overview');
Route::livewire('activities/{activity}/overview/{user}', Student::class)->name('student');
