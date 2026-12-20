# Loaded by mkxp-z before the game's scripts. Leave the game's data and saves untouched.
module NolaText
  FAMILY, STYLE = File.readlines('Nola RGSS/font.txt', encoding: 'UTF-8').map(&:chomp) if File.file?('Nola RGSS/font.txt')
  LOG = 'nola-rgss-missing.jsonl'
  WORDS = HTTPLite::JSON.parse(File.binread('nola-rgss.json').force_encoding('UTF-8')).to_h
  SEEN = WORDS.values.to_h { |value| [value, true] }
  if File.file?(LOG)
    File.foreach(LOG, encoding: 'UTF-8') do |line|
      begin
        SEEN[HTTPLite::JSON.parse(line)] = true
      rescue StandardError
        next
      end
    end
  end

  def self.translate(value, glyph = false)
    return value unless value.is_a?(String)
    text = value.dup.force_encoding('UTF-8')
    return value unless text.valid_encoding?
    return WORDS[text].dup if WORDS.key?(text)
    return value if SEEN[text] || (glyph && text.length < 2) || !text.match?(/\p{L}/)
    @log ||= File.open(LOG, 'ab').tap { |stream| stream.sync = true }
    @log.write(HTTPLite::JSON.stringify(text) + "\n")
    SEEN[text] = true
    value
  rescue StandardError
    value
  end

  module Drawing
    def nola_font(value)
      return yield unless defined?(FAMILY) && value.is_a?(String) && !value.ascii_only?
      font.name = FAMILY if font.name != FAMILY
      strengthen = STYLE == 'bold' && !font.bold
      font.bold = true if strengthen
      yield
    ensure
      font.bold = false if strengthen
    end

    def draw_text(*args)
      i = args.first.is_a?(Rect) ? 1 : 4
      args[i] = NolaText.translate(args[i], true) if args.length > i
      nola_font(args[i]) { super(*args) }
    end

    def text_size(value)
      text = NolaText.translate(value, true)
      nola_font(text) { super(text) }
    end
  end

  # Capture dialogue before the message window animates it one glyph at a time.
  # Read only events on the current map and the common events the game has loaded.
  def self.collect(commands)
    return unless commands.is_a?(Array)
    commands.each do |command|
      next unless command.is_a?(RPG::EventCommand)
      case command.code
      when 101
        translate(command.parameters[0]) unless defined?(Game_Message)
      when 401, 405
        translate(command.parameters[0])
      when 102
        Array(command.parameters[0]).each { |choice| translate(choice) }
      end
    end
  end

  def self.common_events
    return unless $data_common_events && !@collected
    $data_common_events.compact.each { |event| collect(event.list) }
    @collected = true
  end

  module MapEvents
    def setup(*args)
      result = super
      begin
        if @map.is_a?(RPG::Map)
          @map.events.each_value do |event|
            event.pages.each { |page| NolaText.collect(page.list) }
          end
        end
        NolaText.common_events
      rescue StandardError => error
        warn error.message
      end
      result
    end
  end

  module Messages
    def texts
      lines = super
      lines.map! { |line| NolaText.translate(line) } if lines.is_a?(Array) && !lines.frozen?
      lines
    end

    def add(*args)
      args[0] = NolaText.translate(args[0]) unless args.empty?
      super(*args)
    end

    def choices=(choices)
      super(choices.is_a?(Array) ? choices.map { |line| NolaText.translate(line) } : choices)
    end
  end

  module XpMessages
    def message_text=(value)
      super(value.is_a?(String) ? value.lines.map { |line| NolaText.translate(line.chomp) + line[/\r?\n?\z/] }.join : value)
    end
  end

  # Some games keep a hidden command window for input and draw each label as a sprite.
  def self.label_sprites(count)
    candidates = ObjectSpace.each_object(Sprite).select do |sprite|
      next false if sprite.disposed? || !sprite.visible
      image = sprite.bitmap
      next false unless image && !image.disposed?
      rect = sprite.src_rect
      rect.width == image.width && rect.height == image.height && image.width > image.height
    end
    groups = candidates.group_by { |s| [s.viewport, s.z, s.bitmap.width, s.bitmap.height] }
    matches = groups.values.select do |items|
      next false unless items.length == count
      items.sort_by! { |s| [s.y, s.x] }
      dx = items[1].x - items[0].x
      dy = items[1].y - items[0].y
      next false unless (dx.zero? && dy >= items.first.bitmap.height) ||
                        (dy.zero? && dx >= items.first.bitmap.width)
      next false unless items.each_cons(2).all? { |a, b| b.x - a.x == dx && b.y - a.y == dy }
      items.all? do |sprite|
        image = sprite.bitmap
        [0, image.width - 1].product([0, image.height - 1]).all? { |x, y| image.get_pixel(x, y).alpha.zero? }
      end
    end
    matches.first if matches.one?
  end

  MenuLabel = Struct.new(:sprite, :original, :bitmap, :position, :text, :selected)

  module ImageCommands
    def nola_release_labels
      @nola_labels&.each do |label|
        sprite = label.sprite
        if !sprite.disposed? && sprite.bitmap.equal?(label.bitmap) && !label.original.disposed?
          sprite.bitmap = label.original
        end
        label.bitmap.dispose unless label.bitmap.disposed?
      end
      @nola_labels = nil
    end

    def nola_update_labels
      if disposed? || visible
        nola_release_labels if @nola_labels
        return
      end
      return unless active
      unless @nola_labels
        @nola_labels = []
        return if item_max < 2
        words = item_max.times.map { |i| command_name(i) }
        targets = words.map { |name| NolaText.translate(name) }
        return if words == targets
        sprites = NolaText.label_sprites(item_max)
        return unless sprites
        sprites.each_with_index do |sprite, i|
          next if words[i] == targets[i]
          original = sprite.bitmap
          label = Bitmap.new(original.width, original.height)
          @nola_labels << MenuLabel.new(sprite, original, label, i, targets[i])
          label.font.size = [line_height, label.height].min
        end
      end
      @nola_labels.each do |label|
        sprite = label.sprite
        bitmap = label.bitmap
        next if sprite.disposed? || bitmap.disposed?
        selected = label.position == index
        if label.selected != selected
          label.selected = selected
          bitmap.clear
          bitmap.font.bold = selected
          bitmap.font.color.alpha = selected ? 255 : 190
          bitmap.draw_text(bitmap.rect, label.text, 1)
        end
        next if sprite.bitmap.equal?(bitmap)
        label.original = sprite.bitmap if sprite.bitmap
        sprite.bitmap = bitmap
      end
    rescue StandardError => error
      warn error.message
      nola_release_labels
      @nola_labels = []
    end

    def update(*args)
      result = super
      nola_update_labels
      result
    end

    def dispose
      nola_release_labels
      super
    end
  end

  # Wait for the game to define its message class before attaching the adapter.
  module Startup
    def update(*args)
      unless @nola_ready
        Game_Map.prepend(MapEvents) if defined?(Game_Map) && !(Game_Map < MapEvents)
        if defined?(Window_Command) && Window_Command.method_defined?(:command_name) && !(Window_Command < ImageCommands)
          Window_Command.prepend(ImageCommands)
        end
        if defined?(Game_Message)
          Game_Message.prepend(Messages)
          @nola_ready = true
        elsif defined?(Game_Temp) && Game_Temp.method_defined?(:message_text=)
          Game_Temp.prepend(XpMessages)
          @nola_ready = true
        end
      end
      super
    end
  end
end

Bitmap.prepend(NolaText::Drawing)
Graphics.singleton_class.prepend(NolaText::Startup)
