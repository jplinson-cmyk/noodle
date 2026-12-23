@foreach ($categories as $category)
    <option value="{{ $category->id }}">{{ str_repeat("\u{00A0}\u{00A0}\u{00A0}", $category->depth) }}{{ $category->name }} ({{ $category->questions_count }})</option>
@endforeach
