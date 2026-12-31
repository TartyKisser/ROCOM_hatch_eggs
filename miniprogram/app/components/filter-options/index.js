Component({
  options: { styleIsolation: 'apply-shared' },
  properties: {
    disabled: Boolean,
    fields: { type: Array, value: [] },
  },
  data: { openIndex: -1, subOpen: false },
  methods: {
    toggleField({ currentTarget: { dataset: { index, menu } } }) {
      const subOpen = menu === 'sub'
      const field = this.data.fields[index]
      const target = subOpen ? field?.subfilter : field
      if (this.data.disabled || !target || target.options.length < 2) return
      if (index === this.data.openIndex && subOpen === this.data.subOpen) return this.close()
      this.setData({ openIndex: index, subOpen })
    },

    selectOption({ currentTarget: { dataset: { index } } }) {
      const { fields, openIndex, subOpen } = this.data
      const field = fields[openIndex]
      const menu = subOpen ? field?.subfilter : field
      const option = menu?.options[index]
      if (this.data.disabled || !option) return
      this.close()
      if (menu.index !== index) {
        this.triggerEvent('change', { key: field.key, index: subOpen ? field.index : index, value: option.value ?? index })
      }
    },

    close() {
      if (this.data.openIndex >= 0) this.setData({ openIndex: -1, subOpen: false })
    },
  },
})
