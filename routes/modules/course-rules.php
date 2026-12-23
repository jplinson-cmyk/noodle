<?php

use App\Courses\ExportCompletion;
use App\Livewire\CourseTools\CompletionReport;
use App\Livewire\CourseTools\CompletionSettings;
use App\Livewire\CourseTools\CopyCourse;
use App\Livewire\CourseTools\ImportCourse;
use App\Livewire\CourseTools\MyCompletion;
use App\Livewire\CourseTools\ResetCourse;
use Illuminate\Support\Facades\Route;

Route::livewire('/courses/{course}/completion', CompletionSettings::class)->name('courses.completion');
Route::livewire('/courses/{course}/completion/mine', MyCompletion::class)->name('courses.completion.mine');
Route::livewire('/courses/{course}/reports/completion', CompletionReport::class)->name('courses.completion.report');
Route::get('/courses/{course}/reports/completion/export', ExportCompletion::class)->name('courses.completion.export');
Route::livewire('/courses/{course}/import', ImportCourse::class)->name('courses.import');
Route::livewire('/courses/{course}/copy', CopyCourse::class)->name('courses.copy');
Route::livewire('/courses/{course}/reset', ResetCourse::class)->name('courses.reset');
