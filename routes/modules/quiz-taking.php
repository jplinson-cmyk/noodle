<?php

use App\Livewire\Quizzes\Reports\Grades;
use App\Livewire\Quizzes\Reports\ManualGrading;
use App\Livewire\Quizzes\Reports\Overrides;
use App\Livewire\Quizzes\Reports\QuizStatistics;
use App\Livewire\Quizzes\Reports\Responses;
use App\Livewire\Quizzes\Taking\AttemptSummary;
use App\Livewire\Quizzes\Taking\PreviewQuiz;
use App\Livewire\Quizzes\Taking\ReviewAttempt;
use App\Livewire\Quizzes\Taking\TakeQuiz;
use Illuminate\Support\Facades\Route;

Route::livewire('attempts/{attempt}', TakeQuiz::class)->name('quizzes.attempt');
Route::livewire('attempts/{attempt}/summary', AttemptSummary::class)->name('quizzes.summary');
Route::livewire('attempts/{attempt}/review', ReviewAttempt::class)->name('quizzes.review');

Route::livewire('activities/{activity}/preview', PreviewQuiz::class)->name('quizzes.preview');
Route::livewire('activities/{activity}/reports', Grades::class)->name('quizzes.reports');
Route::livewire('activities/{activity}/reports/responses', Responses::class)->name('quizzes.reports.responses');
Route::livewire('activities/{activity}/reports/statistics', QuizStatistics::class)->name('quizzes.reports.statistics');
Route::livewire('activities/{activity}/reports/manual-grading', ManualGrading::class)->name('quizzes.reports.manual');
Route::livewire('activities/{activity}/overrides', Overrides::class)->name('quizzes.overrides');
