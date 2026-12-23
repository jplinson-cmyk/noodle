<?php

use App\Livewire\Quizzes\Authoring\AttemptList;
use App\Livewire\Quizzes\Authoring\MarkAttempt;
use App\Livewire\Quizzes\Authoring\Questions;
use Illuminate\Support\Facades\Route;

Route::livewire('/activities/{activity}/questions', Questions::class)->name('quizzes.questions');
Route::livewire('/activities/{activity}/attempts', AttemptList::class)->name('quizzes.attempts');
Route::livewire('/attempts/{attempt}/mark', MarkAttempt::class)->name('quizzes.mark');
