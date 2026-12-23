<?php

use App\Livewire\Courses\Catalogue;
use App\Livewire\Courses\CreateCourse;
use App\Livewire\Courses\EditCourse;
use App\Livewire\Courses\JoinCourse;
use App\Livewire\Courses\Participants;
use Illuminate\Support\Facades\Route;

Route::livewire('/courses', Catalogue::class)->name('courses.index');
Route::livewire('/courses/create', CreateCourse::class)->name('courses.create');
Route::livewire('/courses/{course}/settings', EditCourse::class)->name('courses.edit');
Route::livewire('/courses/{course}/join', JoinCourse::class)->name('courses.join');
Route::livewire('/courses/{course}/participants', Participants::class)->name('courses.participants');
