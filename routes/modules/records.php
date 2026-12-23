<?php

use App\Livewire\Records\FieldEditor;
use App\Livewire\Records\PresetPicker;
use App\Livewire\Records\RecordForm;
use App\Livewire\Records\RecordImport;
use App\Livewire\Records\RecordPage;
use App\Livewire\Records\TemplateEditor;
use App\Records\Spreadsheet;
use Illuminate\Support\Facades\Route;

Route::prefix('activities/{activity}/database')->name('records.')->group(function () {
    Route::livewire('fields', FieldEditor::class)->name('fields');
    Route::livewire('templates', TemplateEditor::class)->name('templates');
    Route::livewire('presets', PresetPicker::class)->name('presets');

    Route::livewire('entries', RecordPage::class)->name('single');
    Route::livewire('entries/create', RecordForm::class)->name('create');
    Route::livewire('entries/import', RecordImport::class)->name('import');
    Route::get('entries/export', Spreadsheet::class)->name('export');
    Route::livewire('entries/{entry}', RecordPage::class)->where('entry', '[0-9]{1,18}')->name('entry');
    Route::livewire('entries/{entry}/edit', RecordForm::class)->where('entry', '[0-9]{1,18}')->name('edit');
});
