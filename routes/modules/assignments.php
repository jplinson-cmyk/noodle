<?php

use App\Assignments\DownloadSubmissions;
use App\Livewire\Assignments\GradingFormEditor;
use App\Livewire\Assignments\MarkSubmission;
use App\Livewire\Assignments\Overrides;
use App\Livewire\Assignments\SubmissionList;
use Illuminate\Support\Facades\Route;

Route::livewire('activities/{activity}/submissions', SubmissionList::class)->name('assignments.submissions');
Route::get('activities/{activity}/submissions/download', DownloadSubmissions::class)->middleware('throttle:download')->name('assignments.download');
Route::livewire('activities/{activity}/grader/{participant}', MarkSubmission::class)->name('assignments.grader');
Route::livewire('activities/{activity}/grading-form', GradingFormEditor::class)->name('assignments.grading-form');
Route::livewire('activities/{activity}/assignment-overrides', Overrides::class)->name('assignments.overrides');
Route::livewire('submissions/{submission}', MarkSubmission::class)->name('assignments.mark');
