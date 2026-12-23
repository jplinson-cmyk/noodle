<?php

use App\Backups\DownloadBackup;
use App\Livewire\Admin\CategoryManager;
use App\Livewire\Admin\Courses\BackupList;
use App\Livewire\Admin\Courses\CategoryForm;
use App\Livewire\Admin\Courses\CourseBackups;
use App\Livewire\Admin\Courses\RestoreBackup;
use App\Livewire\Admin\Server\OutgoingMail;
use App\Livewire\Admin\Server\TaskList;
use Illuminate\Support\Facades\Route;

Route::livewire('/admin/courses', CategoryManager::class)->name('admin.courses');
Route::livewire('/admin/categories/create', CategoryForm::class)->name('admin.categories.create');
Route::livewire('/admin/categories/{category}/edit', CategoryForm::class)->whereNumber('category')->name('admin.categories.edit');
Route::livewire('/admin/backups', BackupList::class)->name('admin.backups');
Route::livewire('/admin/restore', RestoreBackup::class)->name('admin.restore');
Route::livewire('/admin/mail', OutgoingMail::class)->name('admin.mail');
Route::livewire('/admin/tasks', TaskList::class)->name('admin.tasks');

Route::livewire('/courses/{course}/backups', CourseBackups::class)->whereNumber('course')->name('courses.backups');
Route::get('/backups/{backup}/download', DownloadBackup::class)->whereNumber('backup')->name('backups.download');
