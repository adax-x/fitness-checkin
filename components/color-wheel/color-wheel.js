const {normalizeColor,hsvToHex,hexToHsv,wheelPoint} = require('../../utils/color')
Component({
  properties:{color:{type:String,value:'#00C853'},title:{type:String,value:'自定义颜色'},occupied:{type:Array,value:[]},busy:{type:Boolean,value:false}},
  data:{draft:'#00C853',brightness:78,shade:0,markerX:50,markerY:50,taken:false,canvasError:false},
  lifetimes:{
    attached:function(){this._hsv=hexToHsv(this.properties.color);this.updateDraft(this.properties.color)},
    ready:function(){this.drawWheel()},
    detached:function(){this._disposed=true}
  },
  observers:{occupied:function(){if(this._hsv)this.updateDraft(this.data.draft)}},
  methods:{
    stop:function(){},
    updateDraft:function(exact){
      var hsv=this._hsv,angle=(hsv.h-90)*Math.PI/180
      var color=normalizeColor(exact)||hsvToHex(hsv.h,hsv.s,hsv.v)
      this.setData({draft:color,brightness:Math.round(hsv.v*100),shade:1-hsv.v,markerX:50+Math.cos(angle)*hsv.s*50,markerY:50+Math.sin(angle)*hsv.s*50,
        taken:this.properties.occupied.some(function(c){return normalizeColor(c)===color})})
    },
    drawWheel:function(){
      var that=this
      this.createSelectorQuery().select('#wheel').fields({node:true,size:true}).exec(function(res){
        if(that._disposed)return
        try {
          if(!res[0]||!res[0].node)throw new Error('Canvas unavailable')
          var canvas=res[0].node,size=280,ctx=canvas.getContext('2d')
          canvas.width=size;canvas.height=size
          var pixels=ctx.createImageData(size,size)
          for(var y=0;y<size;y++)for(var x=0;x<size;x++){
            var p=wheelPoint(x+.5,y+.5,size),distance=Math.hypot(x+.5-size/2,y+.5-size/2),i=(y*size+x)*4
            if(distance>size/2)continue
            var hex=hsvToHex(p.h,p.s,1)
            pixels.data[i]=parseInt(hex.slice(1,3),16);pixels.data[i+1]=parseInt(hex.slice(3,5),16);pixels.data[i+2]=parseInt(hex.slice(5,7),16);pixels.data[i+3]=Math.round(Math.min(1,size/2-distance)*255)
          }
          ctx.putImageData(pixels,0,0)
        }catch(err){that.setData({canvasError:true})}
      })
    },
    start:function(e){
      if(this.properties.busy)return
      var that=this,touch=e.touches&&e.touches[0]
      if(!touch)return
      this._touching=true
      this.createSelectorQuery().select('.wheel-surface').boundingClientRect(function(rect){
        if(!that._touching||!rect)return
        that._rect=rect;that.pick(touch)
      }).exec()
    },
    move:function(e){if(this._touching&&e.touches&&e.touches[0])this.pick(e.touches[0])},
    end:function(e){if(this._touching&&e.changedTouches&&e.changedTouches[0])this.pick(e.changedTouches[0]);this._touching=false},
    cancelTouch:function(){this._touching=false},
    pick:function(touch){
      var rect=this._rect
      if(!rect||this.properties.busy)return
      var x=touch.clientX===undefined?touch.pageX:touch.clientX,y=touch.clientY===undefined?touch.pageY:touch.clientY
      var point=wheelPoint((x-rect.left)*280/rect.width,(y-rect.top)*280/rect.height,280)
      this._hsv.h=point.h;this._hsv.s=point.s;this.updateDraft()
    },
    changeBrightness:function(e){if(this.properties.busy)return;this._hsv.v=e.detail.value/100;this.updateDraft()},
    confirm:function(){
      if(this.properties.busy)return
      if(this.data.taken){wx.showToast({title:'主题颜色已被选择',icon:'none'});return}
      this.triggerEvent('confirm',{color:this.data.draft})
    },
    close:function(){if(!this.properties.busy)this.triggerEvent('cancel')}
  }
})
