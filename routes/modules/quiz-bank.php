<?php

use App\Livewire\Quizzes\Authoring\BankCategories;
use App\Livewire\Quizzes\Authoring\EditQuestion;
use App\Livewire\Quizzes\Authoring\ExportQuestions;
use App\Livewire\Quizzes\Authoring\ImportQuestions;
use App\Livewire\Quizzes\Authoring\PreviewQuestion;
use App\Livewire\Quizzes\Authoring\QuestionBank;
use App\Quizzes\EssayFiles;
use Illuminate\Support\Facades\Route;

Route::livewire('/courses/{course}/questions', QuestionBank::class)->name('courses.questions');
Route::livewire('/courses/{course}/questions/categories', BankCategories::class)->name('courses.questions.categories');
Route::livewire('/courses/{course}/questions/import', ImportQuestions::class)->name('courses.questions.import');
Route::livewire('/courses/{course}/questions/export', ExportQuestions::class)->name('courses.questions.export');
Route::livewire('/courses/{course}/questions/create', EditQuestion::class)->name('courses.questions.create');
Route::livewire('/courses/{course}/questions/{question}/edit', EditQuestion::class)->whereNumber('question')->name('courses.questions.edit');
Route::livewire('/courses/{course}/questions/{question}/preview', PreviewQuestion::class)->whereNumber('question')->name('courses.questions.preview');
Route::get('/quiz-files/{file}', EssayFiles::class)->whereNumber('file')->name('quizzes.answers.file');
