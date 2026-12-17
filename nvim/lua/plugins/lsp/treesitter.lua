local languages = {
  "bash",
  "css",
  "go",
  "gomod",
  "gowork",
  "gosum",
  "javascript",
  "json",
  "json5",
  "lua",
  "markdown",
  "markdown_inline",
  "python",
  "tsx",
  "typescript",
  "vim",
  "vimdoc",
  "vue",
  "yaml",
}

return {
  {
    "nvim-treesitter/nvim-treesitter",
    branch = "main",
    lazy = false,
    build = ":TSUpdate",
    config = function()
      require("nvim-treesitter").install(languages)

      vim.api.nvim_create_autocmd("FileType", {
        group = vim.api.nvim_create_augroup("treesitter", { clear = true }),
        callback = function(event)
          -- Fails for filetypes without a parser, which keep regex highlighting
          if pcall(vim.treesitter.start, event.buf) then
            vim.bo[event.buf].indentexpr = "v:lua.require'nvim-treesitter'.indentexpr()"
          end
        end,
      })

      -- Incremental selection, on top of Neovim's built-in an/in
      vim.keymap.set("n", "<C-space>", "van", { remap = true, desc = "Select node" })
      vim.keymap.set("x", "<C-space>", "an", { remap = true, desc = "Select parent node" })
      vim.keymap.set("x", "<bs>", "in", { remap = true, desc = "Select child node" })
    end,
  },
}
