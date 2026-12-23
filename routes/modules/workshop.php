<?php

use App\Livewire\Workshop\Allocations;
use App\Livewire\Workshop\Assess;
use App\Livewire\Workshop\FormEditor;
use App\Livewire\Workshop\SubmissionForm;
use App\Livewire\Workshop\SubmissionPage;
use Illuminate\Support\Facades\Route;

Route::prefix('activities/{activity}/workshop')->group(function () {
    Route::livewire('form', FormEditor::class)->name('workshops.form');
    Route::livewire('allocations', Allocations::class)->name('workshops.allocations');
    Route::livewire('submit', SubmissionForm::class)->name('workshops.submit');
    Route::livewire('examples/{exampleKey}', SubmissionForm::class)->where('exampleKey', 'new|[0-9]{1,18}')->name('workshops.example');
    Route::livewire('submissions/{submissionId}', SubmissionPage::class)->whereNumber('submissionId')->name('workshops.submission');
    Route::livewire('submissions/{submissionId}/assess', Assess::class)->whereNumber('submissionId')->name('workshops.assess');
});
