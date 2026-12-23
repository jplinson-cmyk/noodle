<?php

use App\Livewire\Resources\ChapterForm;
use App\Livewire\Resources\ChoiceResponses;
use App\Livewire\Resources\FolderFiles;
use App\Resources\ExportAnswers;
use App\Resources\OpenResource;
use App\Resources\PrintBook;
use App\Resources\ServeFile;
use Illuminate\Support\Facades\Route;

Route::get('files/{file}/download', [ServeFile::class, 'download'])->name('files.download');
Route::get('files/{file}/play', [ServeFile::class, 'play'])->name('files.play');

Route::get('activities/{activity}/open', OpenResource::class)->name('resources.open');

Route::livewire('activities/{activity}/files', FolderFiles::class)->name('folders.files');
Route::get('activities/{activity}/files/download', [ServeFile::class, 'folder'])->middleware('throttle:download')->name('folders.download');

Route::livewire('activities/{activity}/chapters/create', ChapterForm::class)->name('books.chapters.create');
Route::livewire('activities/{activity}/chapters/{chapter}/edit', ChapterForm::class)->where('chapter', '[0-9]{1,18}')->name('books.chapters.edit');
Route::get('activities/{activity}/print', PrintBook::class)->name('books.print');

Route::livewire('activities/{activity}/choice-responses', ChoiceResponses::class)->name('choices.responses');
Route::get('activities/{activity}/choice-responses/export', ExportAnswers::class)->name('choices.export');
