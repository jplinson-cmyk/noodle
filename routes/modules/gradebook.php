<?php

use App\Grades\ExportGrades;
use App\Livewire\Grades\CourseGrades;
use App\Livewire\Grades\ExportOptions;
use App\Livewire\Grades\History;
use App\Livewire\Grades\Import;
use App\Livewire\Grades\LetterList;
use App\Livewire\Grades\MyGrades;
use App\Livewire\Grades\OutcomeList;
use App\Livewire\Grades\Overview;
use App\Livewire\Grades\ScaleList;
use App\Livewire\Grades\Setup;
use App\Livewire\Grades\SingleView;
use App\Livewire\Grades\Summary;
use App\Livewire\Grades\UserReport;
use Illuminate\Support\Facades\Route;

Route::livewire('grades', Overview::class)->name('grades.overview');
Route::livewire('courses/{course}/my-grades', MyGrades::class)->name('grades.mine');

Route::prefix('courses/{course}/grades')->name('grades.')->group(function () {
    Route::livewire('/', CourseGrades::class)->name('course');
    Route::livewire('history', History::class)->name('history');
    Route::livewire('summary', Summary::class)->name('summary');
    Route::livewire('outcomes', OutcomeList::class)->name('outcomes');
    Route::livewire('single', SingleView::class)->name('single');
    Route::livewire('user', UserReport::class)->name('user');
    Route::livewire('setup', Setup::class)->name('setup');
    Route::livewire('letters', LetterList::class)->name('letters');
    Route::livewire('scales', ScaleList::class)->name('scales');
    Route::livewire('import', Import::class)->name('import');
    Route::livewire('export-options', ExportOptions::class)->name('export.options');
    Route::get('export', ExportGrades::class)->middleware('throttle:download')->name('export');
});

// The same pages without a course are the site's own scales and letters.
Route::livewire('admin/scales', ScaleList::class)->name('admin.scales');
Route::livewire('admin/grade-letters', LetterList::class)->name('admin.letters');
